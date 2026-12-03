const {test}=require('node:test');const assert=require('node:assert/strict');
const {createRemoteReadiness}=require('../src/services/remoteReadiness');
const {createRemoteManufacturing}=require('../src/services/remoteManufacturing');
const {createCommandHandler}=require('../src/iot/commandHandler');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const vm=require('node:vm');
function fixture(){
 const lines=[],calls=[];
 const idle={idle:true,screenIsPaying:false,screenRemainingSeconds:0,screenOrderCount:0};
 const window={isDestroyed:()=>false,webContents:{executeJavaScript:async()=>{calls.push('screen');return idle;}}};
 const deps={getWindow:()=>window,readBoard:async()=>{calls.push('RD1');return {_length:41,autoOperationState:'정지'};},logger:{info:s=>lines.push(s),error:s=>lines.push(s)}};
 return {deps,lines,calls,window,idle};
}
test('readiness preserves two screen checks and three board reads; correlates successful checkpoints',async()=>{
 const f=fixture();await createRemoteReadiness(f.deps)({requestId:'test-request'});
 assert.deepEqual(f.calls,['screen','RD1','RD1','RD1','screen']);
 assert.ok(f.lines.every(s=>s.includes('test-request')));assert.ok(f.lines.some(s=>s.includes('SCREEN_RECHECK') && s.includes('SUCCEEDED')));
});
test('screen busy is logged with snapshot and never touches PCB',async()=>{
 const f=fixture();f.window.webContents.executeJavaScript=async()=>({idle:false,screenIsPaying:true,screenRemainingSeconds:99,screenOrderCount:2,password:'never log'});
 await assert.rejects(createRemoteReadiness(f.deps)({requestId:'id'}),e=>{
  assert.equal(e.remoteDiagnostic.reasonCode,'LOCAL_ORDER_BUSY');assert.equal(e.remoteDiagnostic.checkStep,'SCREEN_INITIAL');
  assert.equal(e.remoteDiagnostic.screenOrderCount,2);return true;
 });
 assert.equal(f.calls.length,0);assert.ok(f.lines.some(s=>s.includes('LOCAL_ORDER_BUSY')));assert.ok(!f.lines.join('').includes('never log'));
});
test('renderer expression preserves payment, countdown and cart idle conditions',async()=>{
 for(const globals of [{isPaying:true,remainingSeconds:0,orderList:[]},{isPaying:false,remainingSeconds:62,orderList:[]},
  {isPaying:false,remainingSeconds:0,orderList:[{}]},{}]){
  const f=fixture();f.window.webContents.executeJavaScript=async source=>vm.runInNewContext(source,globals);
  await assert.rejects(createRemoteReadiness(f.deps)(),e=>e.message==='LOCAL_ORDER_BUSY');
  assert.equal(f.calls.length,0);
 }
 const f=fixture();f.window.webContents.executeJavaScript=async source=>vm.runInNewContext(source,{isPaying:false,remainingSeconds:0,orderList:[]});
 await createRemoteReadiness(f.deps)();assert.equal(f.calls.length,3);
});
test('renderer failures, missing replies, short replies and non-stopped PCB have distinct codes',async()=>{
 for(const [reason,patch] of [
  ['WINDOW_UNAVAILABLE',{getWindow:()=>null}],
  ['RENDERER_QUERY_FAILED',{getWindow:()=>({isDestroyed:()=>false,webContents:{executeJavaScript:async()=>{throw Error('private detail');}}})}],
  ['SERIAL_READ_FAILED',{readBoard:async()=>{throw Error('private serial detail');}}],
  ['SERIAL_RESPONSE_MISSING',{readBoard:async()=>null}],
  ['SERIAL_RESPONSE_TOO_SHORT',{readBoard:async()=>({_length:20,autoOperationState:'정지'})}],
  ['MACHINE_NOT_IDLE',{readBoard:async()=>({_length:41,autoOperationState:'세척 중'})}]
 ]){
  const f=fixture();await assert.rejects(createRemoteReadiness({...f.deps,...patch})({requestId:'id'}),e=>e.remoteDiagnostic.reasonCode===reason);
  assert.ok(f.lines.some(s=>s.includes(reason)));assert.ok(!f.lines.join('').includes('private'));
 }
});
test('second-screen busy rejects only after exactly three board reads; logger failure cannot change outcome',async()=>{
 const f=fixture();let n=0;
 f.window.webContents.executeJavaScript=async()=>({...f.idle,idle:++n===1});
 await assert.rejects(createRemoteReadiness(f.deps)(),e=>e.remoteDiagnostic.checkStep==='SCREEN_RECHECK');
 assert.equal(f.calls.filter(c=>c==='RD1').length,3);
 const g=fixture();await createRemoteReadiness({...g.deps,logger:{info:()=>{throw Error();},error:()=>{throw Error();}}})();
});
test('precheck reason survives command handler, progress and local logging without calling manufacturing',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'model-readiness-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const f=fixture(),events=[],local=[];let manufactured=0;
 f.deps.readBoard=async()=>({_length:20,autoOperationState:'정지'});
 const manufacture=createRemoteManufacturing({getUser:()=>({userId:'test005'}),assertReady:createRemoteReadiness(f.deps),stopPolling:()=>{},startPolling:()=>{},startOrder:()=>manufactured++});
 const deviceId='poc-'+'a'.repeat(32),requestId=randomUUID();
 const handler=createCommandHandler({directory,deviceId,userId:'test005',remote:{manufacture},logger:{error:s=>local.push(s)},onProgress:(c,e)=>events.push(e)});
 const result=await handler.handleAsync({version:'1.0',requestId,deviceId,command:'ADMIN_ORDER',issuedAt:Date.now(),expiresAt:Date.now()+60000,
  payload:{orderList:[{userId:'test005',menuId:76,orderId:requestId,name:'test',count:1}]}});
 assert.equal(result.status,'FAILED');assert.equal(manufactured,0);
 const failed=events.find(e=>e.stage==='FAILED');assert.equal(failed.details.reasonCode,'SERIAL_RESPONSE_TOO_SHORT');
 assert.equal(failed.details.responseLength,20);assert.equal(failed.details.sampleIndex,1);
 assert.ok(local[0].includes(requestId));assert.ok(local[0].includes('PCB_STATE'));
});
test('manufacturing failure keeps MANUFACTURE origin after polling recovery',async()=>{
 const manufacture=createRemoteManufacturing({getUser:()=>({userId:'test005'}),assertReady:()=>{},stopPolling:()=>{},startPolling:()=>{},startOrder:()=>{throw Error('private details');}});
 await assert.rejects(manufacture('ADMIN_ORDER',{orderList:[{userId:'test005',menuId:1,orderId:'id',name:'test',count:1}]}),e=>e.remoteDiagnostic.checkStep==='MANUFACTURE');
});
