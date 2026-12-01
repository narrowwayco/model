const {test}=require('node:test');const assert=require('node:assert/strict');
const {startOptionalIot}=require('../src/iot/optional');
test('missing module or initialization failure does not escape into machine startup',()=>{
 const options={logger:{warn:()=>{throw Error('logger failure');}}};
 assert.equal(startOptionalIot(options,()=>{throw Error('module missing');}),null);
 assert.equal(startOptionalIot(options,()=>({initializeMachineIot:()=>{throw Error('bad data');}})),null);
});
test('optional status and shutdown failures never stop original application flow',()=>{
 const c=startOptionalIot({},()=>({initializeMachineIot:()=>({status:()=>{throw Error();},stop:()=>{throw Error();}})}));
 assert.equal(c.status().mqtt.status,'UNAVAILABLE');assert.doesNotThrow(()=>c.stop());
});
