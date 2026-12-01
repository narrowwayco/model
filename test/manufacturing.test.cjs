const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs'),os=require('os'),path=require('path');
const {randomUUID}=require('crypto');
const {validateManufacturingPayload}=require('../src/iot/manufacturingPayload');
const {createRemoteManufacturing}=require('../src/services/remoteManufacturing');
const {createCommandHandler}=require('../src/iot/commandHandler');
const order=()=>({orderList:[{userId:'test005',menuId:1,orderId:'test',name:'test',count:1}]});
test('recipe syrup number and string remain unchanged, mismatched account refused',()=>{
 for(const value of [6,'6']){
  const p={recipe:{userId:'test005',menuId:1,name:'test',items:[{no:1,type:'syrup',value1:value,value2:1,value3:1}]}};
  assert.equal(validateManufacturingPayload('TEST_DRINK',p,'test005').recipe.items[0].value1,value);
  assert.throws(()=>validateManufacturingPayload('TEST_DRINK',p,'other'));
 }
});
test('same Services receive cloned payload and polling recovers on failure',async()=>{
 const calls=[];
 const remote=createRemoteManufacturing({getUser:()=>({userId:'test005'}),assertReady:()=>calls.push('ready'),stopPolling:()=>calls.push('stop'),startPolling:()=>calls.push('start'),startOrder:data=>{data.orderList[0].name='changed';throw Error('service failure');}});
 const p=order();await assert.rejects(remote('ADMIN_ORDER',p));
 assert.deepEqual(calls,['ready','stop','start']);assert.equal(p.orderList[0].name,'test');
});
test('readiness and deadline failures never call manufacturing',async()=>{
 let calls=0;
 const deps={getUser:()=>({userId:'test005'}),assertReady:()=>{},stopPolling:()=>{},startPolling:()=>{},startOrder:()=>calls++};
 await assert.rejects(createRemoteManufacturing({...deps,assertReady:()=>{throw Error('busy');}})('ADMIN_ORDER',order()));
 await assert.rejects(createRemoteManufacturing(deps)('ADMIN_ORDER',order(),{expiresAt:0}));assert.equal(calls,0);
});
test('in-flight duplicate, result retry and process restart never repeat physical Service',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'model-mqtt-manufacturing-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 let finish,calls=0;
 const options={directory,userId:'test005',deviceId:'poc-'+'a'.repeat(32),remote:{manufacture:async()=>{calls++;await new Promise(r=>finish=r);return {operation:'SERVICE_RETURNED'};}}};
 const handler=createCommandHandler(options),input={version:'1.0',requestId:randomUUID(),deviceId:options.deviceId,command:'ADMIN_ORDER',payload:order(),issuedAt:Date.now(),expiresAt:Date.now()+60000};
 const first=handler.handleAsync(input);await Promise.resolve();
 assert.equal(await handler.handleAsync(input),null);assert.equal(handler.pending().length,0);
 // A crash is uncertain: an on-disk reservation must not execute again.
 assert.equal((await createCommandHandler(options).handleAsync(input)).status,'RESULT_UNKNOWN');assert.equal(calls,1);
 finish();assert.equal((await first).status,'SUCCESS');
 assert.equal(handler.pending().length,1);
 assert.equal((await createCommandHandler(options).handleAsync(input)).status,'SUCCESS');assert.equal(calls,1);
});
