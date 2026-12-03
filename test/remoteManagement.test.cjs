const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createRemoteManagement}=require('../src/services/remoteManagement');
const {createCommandHandler}=require('../src/iot/commandHandler');
const {validateManagementPayload}=require('../src/iot/managementPayload');
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'model-management-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const calls=[];
 const remote=createRemoteManagement({app:{relaunch:()=>calls.push('relaunch'),exit:()=>calls.push('exit'),quit:()=>calls.push('quit')},
  exec:(command,cb)=>{calls.push(command);cb(null);},adminUseWash:async p=>calls.push(p),extractorHome:async()=>calls.push('home'),checkForUpdatesManually:async()=>calls.push('update')});
 const opts={directory,deviceId:'poc-'+'a'.repeat(32),userId:'test005',remote};
 const input=command=>({version:'1.0',requestId:randomUUID(),deviceId:opts.deviceId,command,payload:{},issuedAt:Date.now(),expiresAt:Date.now()+60000});
 return {calls,remote,opts,input,handler:createCommandHandler(opts)};
}
test('lifecycle commands run once only after result PUBACK, not on submission, duplicate or journal reload',async t=>{
 for(const command of ['RESTART_APP','SHUTDOWN_APP','RESTART_PC','CHECK_UPDATE']){
  const f=fixture(t),input=f.input(command),result=await f.handler.handleAsync(input);
  assert.equal(result.result.operation,'COMMAND_ACCEPTED');assert.deepEqual(f.calls,[]);
  await f.handler.handleAsync(input);assert.deepEqual(f.calls,[]);
  f.handler.acknowledge(result);await tick();const count=f.calls.length;assert.ok(count>0);
  f.handler.acknowledge(result);await f.handler.handleAsync(input);await tick();assert.equal(f.calls.length,count);
  const restored=createCommandHandler(f.opts);const duplicate=await restored.handleAsync(input);restored.acknowledge(duplicate);await tick();assert.equal(f.calls.length,count);
 }
});
test('lost PUBACK does not execute lifecycle action and restoring a pending result never reboots',async t=>{
 const f=fixture(t),input=f.input('RESTART_PC');await f.handler.handleAsync(input);assert.equal(f.calls.length,0);
 const restored=createCommandHandler(f.opts);restored.acknowledge(restored.pending()[0]);await tick();assert.equal(f.calls.length,0);
});
test('wash/home call existing Services with original channel types and service return evidence',async t=>{
 const f=fixture(t),wash={data:[{type:'coffee'},{type:'syrup',value1:'5'},{type:'garucha',value1:6}]};
 const result=await f.handler.handleAsync({...f.input('WASH'),payload:wash});
 assert.equal(result.result.operation,'SERVICE_RETURNED');assert.deepEqual(f.calls,[wash]);
 const home=await f.handler.handleAsync(f.input('EXTRACTOR_HOME'));assert.equal(home.status,'SUCCESS');assert.equal(f.calls.at(-1),'home');
});
test('expired, retained and invalid requests cannot execute management commands',async t=>{
 const f=fixture(t),input=f.input('RESTART_PC');
 assert.equal((await f.handler.handleAsync({...input,issuedAt:Date.now()-2000,expiresAt:Date.now()-1000})).status,'EXPIRED');
 await assert.rejects(f.handler.handleAsync({...f.input('RESTART_PC')},{retained:true}));
 for(const payload of [{data:[]},{data:[{type:'syrup',value1:'4'}]},{data:[{type:'coffee',url:'x'}]}])assert.throws(()=>validateManagementPayload('WASH',payload));
 assert.throws(()=>validateManagementPayload('RESTART_PC',{shell:'anything'}));assert.throws(()=>validateManagementPayload('REFRESH_MENU',{}));assert.deepEqual(f.calls,[]);
});
