const {test}=require('node:test'),assert=require('node:assert/strict');
const {createDeviceCommandQueue}=require('../src/services/deviceCommandQueue');
const {createRemoteManufacturing}=require('../src/services/remoteManufacturing');
const context=require('../src/services/orderContext');
const tick=()=>new Promise(r=>setImmediate(r));
const hold=()=>{let resolve,reject;const promise=new Promise((ok,no)=>{resolve=ok;reject=no;});return {promise,resolve,reject};};
test('CUP ICE DRINK run concurrently; duplicate CUP waits in FIFO and screen finishes only at idle',async()=>{
 let idle=0;const q=createDeviceCommandQueue({onIdle:()=>idle++}),cup=hold(),ice=hold(),drink=hold(),seen=[];
 const a=q.run({keys:['CUP'],work:()=>{seen.push('cup1');return cup.promise;}});
 const b=q.run({keys:['CUP'],work:()=>{seen.push('cup2');}});
 const c=q.run({keys:['ICE'],work:()=>{seen.push('ice');return ice.promise;}});
 const d=q.run({keys:['DRINK'],work:()=>{seen.push('drink');return drink.promise;}});
 await tick();assert.deepEqual(seen,['cup1','ice','drink']);assert.equal(q.status().CUP,'BUSY');
 cup.resolve();await a;await tick();assert.deepEqual(seen,['cup1','ice','drink','cup2']);assert.equal(idle,0);
 ice.resolve();drink.resolve();await Promise.all([b,c,d]);await tick();assert.equal(idle,1);assert.equal(q.hasWork(),false);
});
test('whole-menu reservation is atomic and rejects while any device is occupied',async()=>{
 const q=createDeviceCommandQueue(),g=hold(),p=q.run({keys:['ICE'],work:()=>g.promise});
 await assert.rejects(q.run({keys:['CUP','ICE','DRINK'],queue:false,work:()=>assert.fail()}),/REMOTE_MACHINE_BUSY/);
 g.resolve();await p;await tick();const all=hold(),x=q.run({keys:['CUP','ICE','DRINK'],queue:false,work:()=>all.promise});
 let ran=false;const cup=q.run({keys:['CUP'],work:()=>{ran=true;}});await tick();assert.equal(ran,false);
 all.resolve();await x;await cup;assert.equal(ran,true);
});
test('expired or disconnected queued work never executes',async()=>{
 let now=1000,ran=0;const q=createDeviceCommandQueue({now:()=>now}),g=hold(),a=q.run({keys:['CUP'],work:()=>g.promise});
 const expired=q.run({keys:['CUP'],expiresAt:1001,work:()=>ran++});const checked=assert.rejects(expired,/COMMAND_EXPIRED/);
 const abort=new AbortController(),cancelled=q.run({keys:['CUP'],signal:abort.signal,work:()=>ran++});
 const checkedCancel=assert.rejects(cancelled,/COMMAND_EXPIRED/);abort.abort();now=1002;g.resolve();
 await Promise.all([a,checked,checkedCancel]);assert.equal(ran,0);
});
test('physical failure ends only that request, releases its resource and continues queued and new work',async()=>{
 const q=createDeviceCommandQueue(),g=hold();let ran=0;
 const a=q.run({keys:['CUP'],work:()=>g.promise}),b=q.run({keys:['CUP'],work:()=>ran++});
 const checkA=assert.rejects(a,/BOARD_FAILURE/);
 g.reject(Error('BOARD_FAILURE'));await Promise.all([checkA,b]);await tick();
 assert.equal(q.status().CUP,'IDLE');assert.equal(ran,1);
 await q.run({keys:['ICE'],work:()=>ran++});assert.equal(ran,2);
 await q.run({keys:['CUP'],work:()=>ran++});assert.equal(ran,3);
});
test('precheck rejection releases resource and bounded queue refuses overflow',async()=>{
 const q=createDeviceCommandQueue({maxPending:1});
 await assert.rejects(q.run({keys:['DRINK'],work:()=>{throw Error('SCREEN_BUSY');}}));await tick();assert.equal(q.status().DRINK,'IDLE');
 const g=hold(),a=q.run({keys:['CUP'],work:()=>g.promise}),b=q.run({keys:['CUP'],work:()=>{}});
 await assert.rejects(q.run({keys:['CUP'],work:()=>assert.fail()}),/DEVICE_QUEUE_FULL/);g.resolve();await Promise.all([a,b]);
});
test('remote transports share one coordinator; CUP and ICE never stop or restart COM1 polling',async()=>{
 const q=createDeviceCommandQueue(),cup=hold(),ice=hold(),drink=hold(),calls=[];
 const deps={coordinator:q,getUser:()=>({userId:'test005'}),assertReady:()=>{},stopPolling:()=>calls.push('stop'),startPolling:()=>calls.push('start'),
  adminCupOrder:()=>{calls.push('cup');return cup.promise;},adminIceOrder:()=>{calls.push('ice');return ice.promise;},adminDrinkOrder:()=>{calls.push('drink');return drink.promise;}};
 const mqtt=createRemoteManufacturing(deps),http=createRemoteManufacturing(deps);
 const recipe={userId:'test005',menuId:1,name:'test',items:[{type:'coffee',value1:1,value2:1,value3:1}]};
 const a=mqtt('CUP_ORDER',{cup:'paper'}),b=http('ICE_ORDER',{recipe:{name:'ice',iceTime:1,waterTime:1}}),c=mqtt('TEST_DRINK',{recipe});
 await tick();assert.ok(calls.includes('cup') && calls.includes('ice') && calls.includes('drink'));assert.equal(calls.filter(x=>x==='stop').length,1);
 cup.resolve();ice.resolve();await Promise.all([a,b]);await tick();assert.equal(calls.includes('start'),false);
 drink.resolve();await c;assert.equal(calls.filter(x=>x==='start').length,1);
});
test('queued commands recheck customer screen and account immediately before execution',async()=>{
 const q=createDeviceCommandQueue(),g=hold();let busy=false,userId='test005',calls=0;
 const remote=createRemoteManufacturing({coordinator:q,getUser:()=>({userId}),assertReady:()=>{if(busy)throw Error('LOCAL_ORDER_BUSY');},adminCupOrder:()=>{calls++;return calls===1?g.promise:undefined;}});
 const a=remote('CUP_ORDER',{cup:'paper'});await tick();const b=remote('CUP_ORDER',{cup:'paper'}),checked=assert.rejects(b,/LOCAL_ORDER_BUSY/);
 await tick();busy=true;g.resolve();await Promise.all([a,checked]);assert.equal(calls,1);await tick();assert.equal(q.status().CUP,'IDLE');
 busy=false;const held=hold(),first=q.run({keys:['CUP'],work:()=>held.promise});await tick();
 const pending=remote('CUP_ORDER',{cup:'paper'}),check=assert.rejects(pending,/ACCOUNT_CHANGED/);await tick();userId='other';held.resolve();await Promise.all([first,check]);assert.equal(calls,1);
});
test('parallel service labels use request-local context',async()=>{
 const first=hold(),seen=[];
 await Promise.all([context.run(async()=>{context.name='cup';await first.promise;seen.push(context.name);}),context.run(async()=>{context.name='ice';seen.push(context.name);first.resolve();})]);
 assert.deepEqual(seen,['ice','cup']);
});
test('shared COM1 readiness reads are serialized independently of parallel device work',async()=>{
 const q=createDeviceCommandQueue(),gate=hold(),seen=[];
 const first=q.prepare(async()=>{seen.push('first');await gate.promise;throw Error('failed-precheck');});
 const checked=assert.rejects(first,/failed-precheck/);
 const second=q.prepare(()=>seen.push('second'));await tick();assert.deepEqual(seen,['first']);
 gate.resolve();await Promise.all([checked,second]);assert.deepEqual(seen,['first','second']);
});
