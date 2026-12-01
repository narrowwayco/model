import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, createPrivateKey, X509Certificate, generateKeyPair, createHash, sign } from 'node:crypto';
import { promisify } from 'node:util';
import forge from 'node-forge';
import { execFileSync } from 'node:child_process';

export function defaultCredentialDirectory() {
  if (process.platform === 'win32') {
    if (!process.env.APPDATA) throw new Error('APPDATA is required');
    return path.join(process.env.APPDATA, 'model-iot-poc', 'iot');
  }
  return path.join(os.homedir(), '.config', 'model-iot-poc', 'iot');
}

function secureDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(directory).isSymbolicLink()) throw new Error('Symlink credential directory rejected');
  if (process.platform === 'win32') {
    // No secrets in command arguments/environment. Only the target directory is passed.
    const script = `
$ErrorActionPreference = 'Stop'
$target = $env:MODEL_IOT_ACL_DIRECTORY
if ((Get-Item -LiteralPath $target -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point rejected' }
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
foreach ($identity in @($sid, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
}
[IO.Directory]::SetAccessControl($target, $acl)
`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      env: { ...process.env, MODEL_IOT_ACL_DIRECTORY: directory }, windowsHide: true, timeout: 10000, stdio: 'pipe',
    });
  } else fs.chmodSync(directory, 0o700);
}

export class CredentialStore {
  constructor({ directory = defaultCredentialDirectory() } = {}) {
    this.directory = path.resolve(directory);
    secureDirectory(this.directory);
    this.generations = path.join(this.directory, 'credentials');
    secureDirectory(this.generations);
    this.manifest = path.join(this.directory, 'registration.json');
    if (fs.existsSync(this.manifest) && fs.lstatSync(this.manifest).isSymbolicLink()) throw new Error('Symlink manifest rejected');
    this.registration = fs.existsSync(this.manifest)
      ? JSON.parse(fs.readFileSync(this.manifest, 'utf8')) : { version: 1, active: null, candidate: null };
    if (this.registration.version !== 1) throw new Error('Unsupported registration version');
    this.registration.retirements ??= [];
    if(!Array.isArray(this.registration.retirements))throw new Error('Invalid retirement queue');
    for(const entry of [this.registration.active,this.registration.candidate,...this.registration.retirements]) {
      if(entry && (!/^[a-f0-9-]{36}$/.test(entry.registrationId || '')
        || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.userId || '')
        || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.deviceId || ''))) throw new Error('Invalid registration metadata');
    }
  }

  selectAccount(userId) {
    if(!/^[a-zA-Z0-9_-]{1,128}$/.test(userId || ''))throw Error('Invalid account');
    const old=this.registration.selectedUserId;this.registration.selectedUserId=userId;
    try{this.commit();}catch(error){this.registration.selectedUserId=old;throw error;}
  }

  connectionRegistration(userId=this.registration.selectedUserId) {
    const entries=[this.registration.candidate,this.registration.active];
    return entries.find(entry=>entry && (!userId || entry.userId===userId)) || null;
  }

  installationId() {
    const file=path.join(this.directory,'installation.json');
    if(fs.existsSync(file)) {
      if(fs.lstatSync(file).isSymbolicLink()) throw new Error('Symlink installation rejected');
      const value=JSON.parse(fs.readFileSync(file,'utf8')).installationId;
      if(!/^[a-f0-9-]{36}$/.test(value || '')) throw new Error('Invalid installation identity');
      return value;
    }
    const installationId=randomUUID();
    fs.writeFileSync(file,JSON.stringify({installationId}),{flag:'wx',mode:0o600});
    return installationId;
  }

  async prepareEnrollment(userId, { rotate=false } = {}) {
    if(!/^[a-zA-Z0-9_-]{1,128}$/.test(userId || '')) throw new Error('Invalid account');
    const installationId=this.installationId();
    const requests=path.join(this.directory,'requests');secureDirectory(requests);
    const pointer=path.join(requests,`${createHash('sha256').update(userId).digest('hex')}.json`);
    if(!rotate && fs.existsSync(pointer)) {
      if(fs.lstatSync(pointer).isSymbolicLink()) throw new Error('Symlink request rejected');
      const record=JSON.parse(fs.readFileSync(pointer,'utf8'));
      if(record.userId!==userId || record.installationId!==installationId || !/^[a-f0-9-]{36}$/.test(record.requestId || '')) throw new Error('Invalid request identity');
      const folder=path.join(requests,record.requestId);
      for(const file of [folder,path.join(folder,'private.key.pem'),path.join(folder,'request.csr.pem')]) if(fs.lstatSync(file).isSymbolicLink()) throw new Error('Symlink key rejected');
      return {installationId,csr:fs.readFileSync(path.join(folder,'request.csr.pem'),'utf8'),privateKeyPem:fs.readFileSync(path.join(folder,'private.key.pem'),'utf8')};
    }
    // Native asynchronous key generation avoids blocking the simulator event loop.
    const keys=await promisify(generateKeyPair)('rsa',{modulusLength:2048,publicExponent:0x10001});
    const privateKeyPem=keys.privateKey.export({format:'pem',type:'pkcs8'});
    const request=forge.pki.createCertificationRequest();
    request.publicKey=forge.pki.publicKeyFromPem(keys.publicKey.export({format:'pem',type:'spki'}));
    request.setSubject([{name:'commonName',value:'model-virtual-poc'}]);
    request.sign(forge.pki.privateKeyFromPem(privateKeyPem),forge.md.sha256.create());
    if(!request.verify()) throw new Error('CSR verification failed');
    const csr=forge.pki.certificationRequestToPem(request);
    const requestId=randomUUID(),folder=path.join(requests,requestId);secureDirectory(folder);
    fs.writeFileSync(path.join(folder,'private.key.pem'),privateKeyPem,{flag:'wx',mode:0o600});
    fs.writeFileSync(path.join(folder,'request.csr.pem'),csr,{flag:'wx',mode:0o600});
    const temporary=`${pointer}.${requestId}.tmp`;
    fs.writeFileSync(temporary,JSON.stringify({requestId,userId,installationId}),{flag:'wx',mode:0o600});fs.renameSync(temporary,pointer);
    return {installationId,csr,privateKeyPem};
  }

  commit() {
    const temporary = path.join(this.directory, `registration-${randomUUID()}.tmp`);
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, `${JSON.stringify(this.registration, null, 2)}\n`);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, this.manifest);
  }

  stage({ userId, deviceId, certificateArn, certificatePem, privateKeyPem, endpoint, topics }) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(userId || '') || !/^[a-zA-Z0-9_-]{1,128}$/.test(deviceId || '')) throw new Error('Invalid registration identity');
    if (!/^arn:aws:iot:ap-northeast-2:103930328445:cert\/[a-f0-9]{64}$/.test(certificateArn || '')) throw new Error('Only company development IoT certificates are allowed');
    const certificate = new X509Certificate(certificatePem);
    const key = createPrivateKey(privateKeyPem);
    if (!certificate.checkPrivateKey(key)) throw new Error('Certificate and private key do not match');
    if (Date.parse(certificate.validFrom) > Date.now() || Date.parse(certificate.validTo) <= Date.now()) throw new Error('Certificate is not currently valid');
    const registrationId = randomUUID();
    const directory = path.join(this.generations, registrationId);
    secureDirectory(directory);
    // Candidate and current active credentials live in separate directories.
    fs.writeFileSync(path.join(directory, 'device.crt.pem'), certificate.toString(), { flag: 'wx', mode: 0o600 });
    fs.writeFileSync(path.join(directory, 'private.key.pem'), key.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
    const metadata = { registrationId, userId, deviceId, certificateArn,
      fingerprint: certificate.fingerprint256, validTo: certificate.validTo, stagedAt: new Date().toISOString() };
    if(endpoint) {
      if(!/^[a-z0-9-]+-ats\.iot\.ap-northeast-2\.amazonaws\.com$/.test(endpoint)) throw new Error('Invalid development IoT endpoint');
      metadata.endpoint=endpoint;
      metadata.topics={command:`model/dev/devices/${deviceId}/command`,response:`model/dev/devices/${deviceId}/response`,status:`model/dev/devices/${deviceId}/status`};
    }
    const previousState=structuredClone(this.registration);
    const previous = this.registration.candidate;
    if(previous && previous.certificateArn!==certificateArn
      && !this.registration.retirements.some(item=>item.registrationId===previous.registrationId))this.registration.retirements.push(previous);
    this.registration.candidate = metadata;
    try { this.commit(); } catch (error) { this.registration=previousState; throw error; }
    return structuredClone(metadata);
  }

  // Internal MQTT client only: never expose keys through HTTP or browser IPC.
  loadCandidateForConnection(registrationId, userId) {
    const candidate = this.registration.candidate;
    if (!candidate || candidate.registrationId !== registrationId || candidate.userId !== userId) throw new Error('Candidate identity mismatch');
    return this.loadRegisteredForConnection(registrationId,userId);
  }

  loadRegisteredForConnection(registrationId,userId) {
    const candidate=[this.registration.candidate,this.registration.active].find(entry=>entry?.registrationId===registrationId && entry.userId===userId);
    if(!candidate || !/^[a-f0-9-]{36}$/.test(registrationId)) throw new Error('Registration identity mismatch');
    if(!/^arn:aws:iot:ap-northeast-2:103930328445:cert\/[a-f0-9]{64}$/.test(candidate.certificateArn || '')) throw new Error('Development certificate required');
    const directory = path.join(this.generations, candidate.registrationId);
    const certFile = path.join(directory, 'device.crt.pem');
    const keyFile = path.join(directory, 'private.key.pem');
    for (const file of [directory, certFile, keyFile]) {
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Symlink credential rejected');
    }
    const cert=fs.readFileSync(certFile), key=fs.readFileSync(keyFile);
    const certificate=new X509Certificate(cert);
    if(!certificate.checkPrivateKey(createPrivateKey(key)) || Date.parse(certificate.validFrom)>Date.now()
      || Date.parse(certificate.validTo)<=Date.now()) throw new Error('Stored certificate invalid');
    return {cert,key};
  }

  // Caller must first verify broker connection, subscription and account/device binding.
  // This method does not itself verify AWS and does not revoke any certificate.
  activateAfterVerifiedConnection(registrationId, userId) {
    const candidate = this.registration.candidate;
    if (!candidate || candidate.registrationId !== registrationId || candidate.userId !== userId) throw new Error('Candidate identity mismatch');
    const previous = structuredClone(this.registration);
    this.registration.active = { ...candidate, verifiedAt: new Date().toISOString() };
    this.registration.candidate = null;
    if(previous.active && previous.active.certificateArn!==candidate.certificateArn
      && !this.registration.retirements.some(item=>item.registrationId===previous.active.registrationId))this.registration.retirements.push(previous.active);
    try { this.commit(); } catch (error) { this.registration = previous; throw error; }
    return { active: structuredClone(this.registration.active), previous: previous.active };
  }

  lifecycleRequest(action,active,old=null) {
    if(this.registration.selectedUserId && this.registration.selectedUserId!==active.userId)throw Error('Selected account mismatch');
    const core={version:'1',action,installationId:this.installationId(),userId:active.userId,
      newDeviceId:active.deviceId,newCertificateId:active.certificateArn.split('/').pop(),
      ...(old?{oldUserId:old.userId,oldDeviceId:old.deviceId,oldCertificateId:old.certificateArn.split('/').pop()}:{}),
      expiresAt:Date.now()+60000};
    const bytes=Buffer.from(JSON.stringify(core));
    const load=entry=>{
      if(!/^[a-f0-9-]{36}$/.test(entry.registrationId))throw Error('Invalid credential directory');
      const folder=path.resolve(this.generations,entry.registrationId);
      if(path.dirname(folder)!==this.generations)throw Error('Credential path escaped');
      const files=[folder,path.join(folder,'device.crt.pem'),path.join(folder,'private.key.pem')];
      for(const file of files)if(fs.lstatSync(file).isSymbolicLink())throw Error('Symlink rejected');
      const cert=new X509Certificate(fs.readFileSync(files[1]));const key=createPrivateKey(fs.readFileSync(files[2]));
      if(!cert.checkPrivateKey(key) || cert.fingerprint256!==entry.fingerprint)throw Error('Retirement key mismatch');
      return key;
    };
    return {core,newProof:sign('sha256',bytes,load(active)).toString('base64'),
      ...(old?{oldProof:sign('sha256',bytes,load(old)).toString('base64')}: {})};
  }

  cleanupRetired(old,confirmedCertificateId) {
    if(old.certificateArn.split('/').pop()!==confirmedCertificateId
      || [this.registration.active,this.registration.candidate].some(entry=>entry?.certificateArn===old.certificateArn))throw Error('Active credential cleanup prohibited');
    const existing=this.registration.retirements.find(entry=>entry.registrationId===old.registrationId);
    if(!existing || existing.certificateArn!==old.certificateArn)throw Error('Unknown retirement');
    if(existing.revokedCertificateId!==confirmedCertificateId)throw Error('Server-confirmed revocation required');
    const folder=path.resolve(this.generations,old.registrationId);
    if(!/^[a-f0-9-]{36}$/.test(old.registrationId) || path.dirname(folder)!==this.generations)throw Error('Unsafe cleanup path');
    // Only named files inside the validated generation are deleted; no recursive deletion.
    let cert;
    const certFile=path.join(folder,'device.crt.pem');
    if(fs.existsSync(folder)){
      if(fs.lstatSync(folder).isSymbolicLink())throw Error('Symlink cleanup rejected');
      if(fs.existsSync(certFile)){
        if(fs.lstatSync(certFile).isSymbolicLink())throw Error('Symlink cleanup rejected');
        cert=new X509Certificate(fs.readFileSync(certFile));
        if(cert.fingerprint256!==old.fingerprint)throw Error('Cleanup certificate mismatch');
      }
      // Remove a draft pointer only if its private key is exactly the retired certificate's key.
      const requests=path.join(this.directory,'requests');
      const pointer=path.join(requests,`${createHash('sha256').update(old.userId).digest('hex')}.json`);
      if(cert && fs.existsSync(pointer)){
        if(fs.lstatSync(requests).isSymbolicLink() || fs.lstatSync(pointer).isSymbolicLink())throw Error('Symlink request rejected');
        const record=JSON.parse(fs.readFileSync(pointer,'utf8'));
        if(record.userId!==old.userId || record.installationId!==this.installationId() || !/^[a-f0-9-]{36}$/.test(record.requestId))throw Error('Invalid cleanup request');
        const draft=path.resolve(requests,record.requestId),keyFile=path.join(draft,'private.key.pem');
        if(path.dirname(draft)!==requests || (fs.existsSync(draft) && fs.lstatSync(draft).isSymbolicLink())
          || (fs.existsSync(keyFile) && fs.lstatSync(keyFile).isSymbolicLink()))throw Error('Unsafe draft cleanup');
        if(fs.existsSync(keyFile) && cert.checkPrivateKey(createPrivateKey(fs.readFileSync(keyFile)))){
          for(const name of ['private.key.pem','request.csr.pem']){
            const file=path.join(draft,name);if(fs.existsSync(file)){if(fs.lstatSync(file).isSymbolicLink())throw Error('Symlink cleanup rejected');fs.unlinkSync(file);}
          }
          fs.unlinkSync(pointer);if(fs.readdirSync(draft).length===0)fs.rmdirSync(draft);
        }
      }
      for(const name of ['private.key.pem','device.crt.pem']){
        const file=path.join(folder,name);if(fs.existsSync(file)){if(fs.lstatSync(file).isSymbolicLink())throw Error('Symlink cleanup rejected');fs.unlinkSync(file);}
      }
      if(fs.readdirSync(folder).length===0)fs.rmdirSync(folder);
    }
    this.registration.retirements=this.registration.retirements.filter(entry=>entry.registrationId!==old.registrationId);
    this.commit();
  }

  markRetirementConfirmed(old,certificateId) {
    const entry=this.registration.retirements.find(item=>item.registrationId===old.registrationId);
    if(!entry || entry.certificateArn.split('/').pop()!==certificateId)throw Error('Retirement receipt mismatch');
    entry.revokedCertificateId=certificateId;entry.revokedAt=new Date().toISOString();this.commit();
  }

  publicStatus() {
    return { available: true, directory: this.directory,
      active: this.registration.active ? { userId: this.registration.active.userId, deviceId: this.registration.active.deviceId, validTo: this.registration.active.validTo } : null,
      candidate: this.registration.candidate ? { userId: this.registration.candidate.userId, deviceId: this.registration.candidate.deviceId } : null,
      selectedUserId:this.registration.selectedUserId || null,pendingRetirements:this.registration.retirements.length,
      mqttConnected: false, note: 'New MQTT connection must be verified before previous installation credentials are retired.' };
  }
}
