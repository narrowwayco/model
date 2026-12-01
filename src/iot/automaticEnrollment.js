const {randomBytes,createHash}=require('crypto');
const BASE='https://w3e145ynx4.execute-api.ap-northeast-2.amazonaws.com';
class AutomaticEnrollment {
    constructor({directory,getUser,startMqtt,isConnected,request=fetch,logger,loadModules=async()=>({
        ...await import('./credentialStore.mjs'),...await import('./enrollmentManager.mjs')})}) {
        Object.assign(this,{directory,getUser,startMqtt,isConnected,request,logger,loadModules});
        this.pending=null;this.token=null;this.manager=null;this.store=null;this.running=false;this.stopped=false;
        this.state={status:'WAITING_FOR_TUNNEL'};
    }
    status(){return {...this.state,...(this.manager?{enrollment:this.manager.status()}:{}),...(this.store?this.store.publicStatus():{}),
        status:this.manager?.status().status || this.state.status,
        mqttConnected:Boolean(this.store?.registration.active && this.isConnected(this.store.registration.active))};}
    async start({afterLogin=false}={}){
        if(this.stopped || this.running)return;
        this.running=true;
        try{
            const user=await this.getUser();if(!user?.userId)throw Error('ACCOUNT_REQUIRED');
            const {CredentialStore,EnrollmentManager}=await this.loadModules();
            if(this.stopped)return;
            this.store??=new CredentialStore({directory:this.directory});
            this.store.selectAccount(user.userId);
            const reusable=this.store.connectionRegistration(user.userId);
            if(reusable && !afterLogin && this.store.registration.active?.registrationId===reusable.registrationId
                && !this.store.registration.candidate && !this.store.registration.retirements.length){
                let valid=false;
                try{this.store.loadRegisteredForConnection(reusable.registrationId,user.userId);valid=true;}catch{}
                if(valid){
                    this.state={status:'USING_EXISTING_CERTIFICATE',userId:user.userId,route:'EXISTING_CERTIFICATE'};
                    if(this.reusingRegistrationId!==reusable.registrationId){this.reusingRegistrationId=reusable.registrationId;this.startMqtt();}
                    return;
                }
            }
            this.reusingRegistrationId=null;
            this.token=null;
            if(typeof user.machineToken==='string' && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(user.machineToken)
                && user.machineToken.length<=4096){
                this.token=user.machineToken;
                this.state={status:'REGISTERING_WITH_LOGIN',userId:user.userId,route:'MACHINE_TOKEN'};
            }else{
            let draft;
            try{draft=await this.store.prepareEnrollment(user.userId);}
            catch{draft=await this.store.prepareEnrollment(user.userId,{rotate:true});}
            const pending={userId:user.userId,installationId:draft.installationId,
                csrHash:createHash('sha256').update(draft.csr).digest('hex'),nonce:randomBytes(32).toString('hex')};
            this.pending=pending;this.state={status:'WAITING_FOR_APPROVED_CHALLENGE',userId:user.userId};
            const res=await this.request(`${BASE}/model_iot_provision_dev?func=bootstrap`,{method:'POST',redirect:'error',
                headers:{'Content-Type':'application/json'},body:JSON.stringify(pending),signal:AbortSignal.timeout(20000)});
            const data=await res.json();
            if(!res.ok || !data.success || !this.token)throw Error('BOOTSTRAP_NOT_DELIVERED');
            this.state={status:'REGISTERING_WITH_TUNNEL',userId:user.userId,route:'TUNNEL_BOOTSTRAP'};
            }
            if(this.stopped || (await this.getUser())?.userId!==user.userId)throw Error('ACCOUNT_CHANGED');
            const auth={status:()=>({authenticated:!this.stopped && !!this.token,user:this.stopped?null:{userId:user.userId}}),
                provision:payload=>this.authorized('model_iot_provision_dev',payload),
                lifecycle:payload=>this.authorized('model_iot_lifecycle_dev',payload)};
            this.manager=new EnrollmentManager({store:this.store,auth,
                onRegistered:()=>this.startMqtt(),isConnected:entry=>this.isConnected(entry)});
            await this.manager.start(user.userId);
            this.state={...this.state,status:this.manager.status().status,userId:user.userId};
        }catch{this.state={status:'REGISTRATION_RETRY_REQUIRED'};}
        finally{this.pending=null;this.running=false;}
    }
    async challenge(body){
        if(this.stopped || !this.pending || !body || (await this.getUser())?.userId!==this.pending.userId)throw Error('NO_PENDING_REGISTRATION');
        for(const key of ['userId','installationId','csrHash','nonce'])if(body[key]!==this.pending[key])throw Error('CHALLENGE_MISMATCH');
        if(typeof body.token!=='string' || body.token.length>4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(body.token))throw Error('INVALID_CHALLENGE');
        this.token=body.token;return {accepted:true};
    }
    async authorized(endpoint,payload){
        const res=await this.request(`${BASE}/${endpoint}`,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:`Bearer ${this.token}`},
            body:JSON.stringify(payload),signal:AbortSignal.timeout(25000)});
        const data=await res.json();if(!res.ok || !data.success){const e=Error('ENROLLMENT_REQUEST_FAILED');e.code=data.error;throw e;}return data;
    }
    async verified(entry){
        if(this.stopped || !this.manager || !this.token)return;
        if((await this.getUser())?.userId!==entry.userId)return;
        await this.manager.confirmConnected(entry);
    }
    stop(){this.stopped=true;this.pending=null;this.token=null;this.manager?.cancel();}
}
module.exports={AutomaticEnrollment};
