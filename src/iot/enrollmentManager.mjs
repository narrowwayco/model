export class EnrollmentManager {
  constructor({ store, auth, onRegistered=()=>{}, isConnected=()=>false,log=()=>{} }) { this.store=store;this.auth=auth;this.onRegistered=onRegistered;this.isConnected=isConnected;this.generation=0;this.state={status:'NOT_STARTED'};this.lifecycleBusy=false;this.log=(event,data)=>{try{log(event,data);}catch{/* Diagnostics must not affect certificate state. */}}; }
  cancel() { this.generation++; this.state={status:'NOT_STARTED'}; }
  status() { return {...this.state,mqttConnected:false}; }
  start(userId) {
    const generation=++this.generation;
    this.state={status:'PREPARING_KEY',userId};
    this.task=this.run(userId,generation).catch(error=>{
      if(generation===this.generation) this.state={status:'FAILED',userId,
        errorCode:/^[A-Z_]{1,60}$/.test(error.code || '')?error.code:'ENROLLMENT_FAILED',
        message:'장비 등록에 실패했습니다. 로그인은 유지됩니다. 잠시 후 등록 재시도를 눌러주세요.'};
    });
    return this.task;
  }
  async run(userId,generation) {
    if(!this.store) throw Error('Storage unavailable');
    let rotate=false;
    const reusable=this.store.connectionRegistration?.(userId);
    if(reusable && this.auth.lifecycle){
      try{this.store.loadRegisteredForConnection(reusable.registrationId,userId);}catch{rotate=true;}
      if(!rotate){
        try{
          const checked=await this.auth.lifecycle(this.store.lifecycleRequest('inspect',reusable));
          if(generation!==this.generation || this.auth.status().user?.userId!==userId)return;
          if(checked.certificateStatus!=='ACTIVE' || checked.newCertificateId!==reusable.certificateArn.split('/').pop())throw Error('Certificate inspection mismatch');
          this.state={status:'CERTIFICATE_SAVED',userId,deviceId:reusable.deviceId,reused:true,message:'동일 계정의 유효한 인증서를 재사용합니다.'};
          this.onRegistered(reusable);return;
        }catch(error){
          if(!['NEW_KEY_PROOF_INVALID','CURRENT_DEVICE_MISMATCH','CERTIFICATE_INACTIVE','CERTIFICATE_NOT_FOUND'].includes(error.code))throw error;
          rotate=true;
        }
      }
    }
    const draft=await this.store.prepareEnrollment(userId,{rotate});
    if(generation!==this.generation || this.auth.status().user?.userId!==userId) return;
    this.state={status:'REGISTERING',userId};
    let response;
    try { response=await this.auth.provision({installationId:draft.installationId,csr:draft.csr}); }
    catch(error) {
      if(error.code!=='CERTIFICATE_INACTIVE') throw error;
      const replacement=await this.store.prepareEnrollment(userId,{rotate:true});
      draft.csr=replacement.csr;draft.privateKeyPem=replacement.privateKeyPem;
      response=await this.auth.provision({installationId:draft.installationId,csr:draft.csr});
    }
    if(generation!==this.generation || this.auth.status().user?.userId!==userId) return;
    if(response.userId!==userId || !/^poc-[a-f0-9]{32}$/.test(response.deviceId || '')) throw Error('Invalid device binding');
    const existing=[this.store.registration.candidate,this.store.registration.active].find(entry=>entry?.userId===userId && entry.certificateArn===response.certificateArn);
    let metadata;
    if(existing?.userId===userId && existing.certificateArn===response.certificateArn) {
      try {
        this.store.loadRegisteredForConnection(existing.registrationId,userId);metadata=existing;
      }catch{
        const replacement=await this.store.prepareEnrollment(userId,{rotate:true});
        response=await this.auth.provision({installationId:replacement.installationId,csr:replacement.csr});
        if(generation!==this.generation || this.auth.status().user?.userId!==userId)return;
        if(response.userId!==userId)throw Error('Invalid replacement binding');
        metadata=this.store.stage({...response,privateKeyPem:replacement.privateKeyPem});
      }
    } else metadata=this.store.stage({...response,privateKeyPem:draft.privateKeyPem});
    this.state={status:'CERTIFICATE_SAVED',userId,deviceId:metadata.deviceId,
      message:'AWS 장비 등록·인증서 저장 완료. MQTT 연결 검증 대기 중이며 기존 인증서는 폐기하지 않았습니다.'};
    try { this.onRegistered(metadata); } catch { /* MQTT cannot change the login/enrollment result. */ }
  }

  async confirmConnected(entry) {
    if(this.lifecycleBusy)return;
    const generation=this.generation;
    const current=()=>generation===this.generation && this.auth.status().user?.userId===entry.userId
      && (!this.store.registration.selectedUserId || this.store.registration.selectedUserId===entry.userId)
      && this.isConnected(entry);
    if(!current())return;
    this.lifecycleBusy=true;
    try {
      this.state={status:'VERIFYING_CERTIFICATE',userId:entry.userId,deviceId:entry.deviceId};
      const activated=await this.auth.lifecycle(this.store.lifecycleRequest('activate',entry));
      if(!current())return;
      if(activated.newCertificateId!==entry.certificateArn.split('/').pop())throw Error('Activation receipt mismatch');
      if(this.store.registration.candidate?.registrationId===entry.registrationId)this.store.activateAfterVerifiedConnection(entry.registrationId,entry.userId);
      this.log('CERTIFICATE_ACTIVATED',{userId:entry.userId,deviceId:entry.deviceId,registrationId:entry.registrationId});
      for(const old of [...this.store.registration.retirements]){
        if(!current())return;
        if(old.certificateArn===entry.certificateArn)continue;
        let receipt=old.revokedCertificateId;
        if(!receipt){
          const result=await this.auth.lifecycle(this.store.lifecycleRequest('retire',entry,old));
          if(result.certificateStatus!=='REVOKED' || result.oldCertificateId!==old.certificateArn.split('/').pop())throw Error('Revocation receipt mismatch');
          receipt=result.oldCertificateId;this.store.markRetirementConfirmed(old,receipt);
        }
        if(!current())return;
        this.store.cleanupRetired(old,receipt);
        this.log('CERTIFICATE_RETIRED',{userId:old.userId,deviceId:old.deviceId,certificateId:receipt,newDeviceId:entry.deviceId});
      }
      this.state={status:'ACTIVE',userId:entry.userId,deviceId:entry.deviceId,message:'현재 인증서 연결 검증 및 이전 설치 인증서 정리 완료.'};
    }catch(error){
      this.log('CERTIFICATE_LIFECYCLE_PENDING',{userId:entry.userId,deviceId:entry.deviceId});
      if(generation===this.generation)this.state={status:'RETIREMENT_PENDING',userId:entry.userId,deviceId:entry.deviceId,
        errorCode:/^[A-Z_]{1,60}$/.test(error.code || '')?error.code:'LIFECYCLE_RETRY_REQUIRED',
        message:'인증서 확인/폐기를 완료하지 못했습니다. 이전 키는 보존하며 로그인 후 등록 재시도로 이어갑니다.'};
    }finally{
      this.lifecycleBusy=false;
      if(generation===this.generation && this.state.status==='VERIFYING_CERTIFICATE')this.state={status:'WAITING_FOR_VERIFIED_CONNECTION',userId:entry.userId,deviceId:entry.deviceId};
    }
  }
}
