const {test}=require('node:test');const assert=require('node:assert/strict');const {createExtraIce}=require('../src/services/extraIce');
const context={menuId:1,menu:'test',cupIndex:1,totalCups:2};
test('physical development build enables extra ice; production does not',()=>{
 const {isExtraIceEnabled}=require('../src/services/extraIce');
 assert.equal(isExtraIceEnabled('development'),true);
 assert.equal(isExtraIceEnabled('production'),false);
 assert.equal(isExtraIceEnabled(''),false);
});
function setup({accept,failRun=false,failSetting=false}={}){
 const calls=[],events=[];let service;
 const ice={sendIceTimePacket:async v=>{calls.push(['ice',v]);if(failSetting)throw Error('setting');},sendWaterTimePacket:async v=>calls.push(['water',v]),sendIceRunPacket:async()=>{calls.push(['run']);if(failRun)throw Error('run');},sendIceStopPacket:async()=>calls.push(['stop'])};
 service=createExtraIce({ice,logger:{info(){},warn(){}},offerMs:20,delay:async()=>{},emit:event=>{events.push(event);if(event.status==='extraIceOffer'&&accept!==undefined)queueMicrotask(()=>service.choose({offerId:event.offerId,accept}));}});
 return {service,calls,events};
}
test('no choice times out without dispensing',async()=>{const {service,calls,events}=setup();await service.offer(context);assert.equal(calls.length,0);assert.equal(events.at(-1).status,'extraIceClosed');});
test('accepted requests ice 3, water string zero, run, stop in order',async()=>{const {service,calls}=setup({accept:true});await service.offer(context);assert.deepEqual(calls,[['ice','3'],['water','0'],['run'],['stop']]);});
test('multiple cups get distinct offers; stale and repeated choices rejected',async()=>{const {service,events,calls}=setup({accept:true});await service.offer(context);const old=events[0].offerId;assert.equal(service.choose({offerId:old,accept:true}),false);await service.offer({...context,cupIndex:2});const offers=events.filter(e=>e.status==='extraIceOffer');assert.notEqual(offers[0].offerId,offers[1].offerId);assert.equal(offers[1].cupIndex,2);assert.equal(calls.filter(c=>c[0]==='run').length,2);});
test('run failure still attempts stop; setup failure never starts',async()=>{const a=setup({accept:true,failRun:true});await assert.rejects(a.service.offer(context),/run/);assert.equal(a.calls.at(-1)[0],'stop');const b=setup({accept:true,failSetting:true});await assert.rejects(b.service.offer(context),/setting/);assert.equal(b.calls.length,1);});
test('skip choice sends no board commands',async()=>{const {service,calls}=setup({accept:false});await service.offer(context);assert.deepEqual(calls,[]);});
