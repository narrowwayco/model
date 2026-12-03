const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createProgressOutbox}=require('../src/iot/progressOutbox');
const context=require('../src/services/remoteProgress');
const {createRemoteManufacturing}=require('../src/services/remoteManufacturing');
test('progress context is request-local and logging errors never alter manufacture',async()=>{
 const a=[],b=[];
 await Promise.all([context.run(e=>a.push(e),async()=>{context.menu({menuId:'1'});await new Promise(r=>setTimeout(r,5));context.report('CUP_DISPENSING');}),
  context.run(e=>b.push(e),async()=>{context.menu({menuId:'2'});context.report('ICE_DISPENSING');})]);
 assert.equal(a[0].details.menuId,'1');assert.equal(b[0].details.menuId,'2');
 context.report('IGNORED');
 let called=0;
 const remote=createRemoteManufacturing({getUser:()=>({userId:'test005'}),assertReady:()=>{},stopPolling:()=>{},startPolling:()=>{},startOrder:()=>{called++;context.report('CUP_DISPENSING');}});
 await remote('ADMIN_ORDER',{orderList:[{userId:'test005',menuId:1,orderId:'x',name:'x',count:1}]},{onProgress:()=>{throw Error('disk unavailable');}});
 assert.equal(called,1);
});
test('outbox persists until database ACK, retries only events, expires at request +7 days',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'model-progress-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 let time=Date.now();const options={directory,deviceId:'poc-'+'a'.repeat(32),userId:'test005',now:()=>time};
 const box=createProgressOutbox(options),cmd={requestId:randomUUID(),command:'ADMIN_ORDER',issuedAt:time};
 box.add(cmd,{stage:'CUP_DISPENSING',status:'STARTED'},1);const event=box.pending()[0];assert.ok(event);
 box.markSent(event);assert.equal(box.pending().length,0);
 const restarted=createProgressOutbox(options);assert.equal(restarted.pending().length,1);
 restarted.acknowledge({...event,sequence:99});assert.equal(restarted.pending().length,1);
 restarted.acknowledge(event);assert.equal(restarted.pending().length,0);
 time+=10001;assert.equal(box.pending().length,1);
 time=cmd.issuedAt+604800000;assert.equal(box.pending().length,0);
});
