const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('events');
const fs=require('fs'),os=require('os'),path=require('path');
const {createHash,randomUUID}=require('crypto');
const forge=require('node-forge');
const {startDevelopmentIot}=require('../src/iot/runtime');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function registrationFixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'model-reconnect-'));
 const keys=forge.pki.rsa.generateKeyPair(1024),cert=forge.pki.createCertificate();
 cert.publicKey=keys.publicKey;cert.serialNumber='01';cert.validity.notBefore=new Date(Date.now()-60000);cert.validity.notAfter=new Date(Date.now()+86400000);
 cert.setSubject([{name:'commonName',value:'local-unit-test'}]);cert.setIssuer(cert.subject.attributes);cert.sign(keys.privateKey,forge.md.sha256.create());
 const der=Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(),'binary');
 const registrationId=randomUUID(),deviceId='poc-'+'a'.repeat(32),base=path.join(directory,'credentials',registrationId);
 fs.mkdirSync(base,{recursive:true});fs.writeFileSync(path.join(base,'device.crt.pem'),forge.pki.certificateToPem(cert));fs.writeFileSync(path.join(base,'private.key.pem'),forge.pki.privateKeyToPem(keys.privateKey));
 fs.writeFileSync(path.join(directory,'registration.json'),JSON.stringify({selectedUserId:'test005',active:{userId:'test005',registrationId,deviceId,endpoint:'aj55a1elxbw5p-ats.iot.ap-northeast-2.amazonaws.com',certificateArn:'arn:aws:iot:ap-northeast-2:103930328445:cert/'+createHash('sha256').update(der).digest('hex')}}));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 return {directory,deviceId};
}
test('disconnect reconnects, resubscribes and sends only completed result without re-execution',async t=>{
 const {directory,deviceId}=registrationFixture(t);
 const sockets=[],logs=[];let finish,calls=0;
 const runtime=startDevelopmentIot({environment:'development',enabled:true,directory,getUser:async()=>({userId:'test005'}),logger:{warn:s=>logs.push(s)},remote:{manufacture:async()=>{calls++;await new Promise(r=>finish=r);return {operation:'SERVICE_RETURNED'};}},connect:(_,options)=>{
  assert.equal(options.keepalive,60);assert.equal(options.reconnectPeriod,0);
  const c=new EventEmitter();c.sent=[];c.subscribe=(topic,opts,cb)=>{c.subscription=topic;cb(null,[{qos:1}]);};c.publish=(topic,data,opts,cb)=>{c.sent.push({topic,data:JSON.parse(data)});cb();};c.end=()=>queueMicrotask(()=>c.emit('close'));sockets.push(c);queueMicrotask(()=>c.emit('connect'));return c;
 }});
 t.after(()=>runtime.stop());
 await wait(20);assert.equal(runtime.status().status,'CONNECTED');
 const command={version:'1.0',requestId:randomUUID(),deviceId,command:'ADMIN_ORDER',payload:{orderList:[{userId:'test005',menuId:1,name:'test',orderId:'test',count:1}]},issuedAt:Date.now(),expiresAt:Date.now()+60000};
 sockets[0].emit('message',`model/dev/devices/${deviceId}/command`,Buffer.from(JSON.stringify(command)),{retain:false});await wait(10);assert.equal(calls,1);
 sockets[0].emit('close');await wait(2200);assert.equal(sockets.length,2);assert.equal(runtime.status().connected,true);
 assert.ok(!sockets[1].sent.some(p=>p.topic.endsWith('/response') && !p.data.eventType));
 assert.ok(sockets[1].sent.some(p=>p.data.eventType==='PROGRESS'));
 finish();await wait(20);
 assert.equal(sockets[1].sent.filter(p=>p.topic.endsWith('/response') && !p.data.eventType).length,1);
 sockets[1].emit('message',`model/dev/devices/${deviceId}/command`,Buffer.from(JSON.stringify(command)),{retain:false});await wait(20);assert.equal(calls,1);
 assert.ok(logs.some(s=>s.includes('RETRY_WAIT')));assert.equal(runtime.status().disconnectCount,1);
});
test('missing close event and stuck verification callbacks recover socket only, preserving in-flight manufacture',async t=>{
 const {directory,deviceId}=registrationFixture(t),sockets=[],timeouts=[];
 let finish,calls=0;
 const timers={setInterval:()=>({unref(){}}),clearInterval(){},
  setTimeout:(callback,ms)=>{const item={callback,ms,active:true,unref(){}};timeouts.push(item);return item;},
  clearTimeout:item=>{if(item)item.active=false;}};
 const runtime=startDevelopmentIot({environment:'development',enabled:true,directory,timers,
  getUser:async()=>({userId:'test005'}),logger:{warn(){}},remote:{manufacture:async()=>{calls++;await new Promise(r=>finish=r);return {operation:'SERVICE_RETURNED'};}},
  connect:()=>{
   const c=new EventEmitter();c.sent=[];
   c.subscribe=(topic,opts,callback)=>{if(sockets.length!==2)callback(null,[{qos:1}]);};
   c.publish=(topic,body,opts,callback)=>{c.sent.push(JSON.parse(body));callback();};
   c.end=()=>{};c.stream={destroy:()=>{c.destroyed=true;}};sockets.push(c);queueMicrotask(()=>c.emit('connect'));return c;
  }});
 t.after(()=>runtime.stop());
 const fire=ms=>{const timer=timeouts.find(item=>item.active && item.ms===ms);assert.ok(timer);timer.active=false;timer.callback();};
 await wait(10);
 const command={version:'1.0',requestId:randomUUID(),deviceId,command:'ADMIN_ORDER',payload:{orderList:[{userId:'test005',menuId:1,name:'test',orderId:'test',count:1}]},issuedAt:Date.now(),expiresAt:Date.now()+60000};
 sockets[0].emit('message',`model/dev/devices/${deviceId}/command`,Buffer.from(JSON.stringify(command)),{retain:false});await wait(10);
 sockets[0].emit('error',Error('DISCONNECTED_WITHOUT_CLOSE'));assert.equal(sockets[0].destroyed,true);
 let retry=timeouts.find(item=>item.active && item.ms<3000);assert.ok(retry);retry.active=false;retry.callback();await wait(10);
 assert.equal(runtime.status().status,'CONNECTING');fire(30000);assert.equal(sockets[1].destroyed,true);
 retry=timeouts.find(item=>item.active && item.ms<4000);assert.ok(retry);retry.active=false;retry.callback();await wait(10);
 assert.equal(runtime.status().connected,true);assert.equal(runtime.status().recoveryCount,2);
 // A stale callback/event from a detached socket cannot corrupt the new connection.
 sockets[0].emit('close');assert.equal(runtime.status().connected,true);
 finish();await wait(10);assert.equal(calls,1);
 assert.ok(sockets[2].sent.some(result=>result.requestId===command.requestId && result.status==='SUCCESS'));
});
test('missing result PUBACK times out, replaces socket, and retries the saved result only',async t=>{
 const {directory,deviceId}=registrationFixture(t),sockets=[],timeouts=[];let statusReads=0;
 const timers={setInterval:()=>({unref(){}}),clearInterval(){},
  setTimeout:(callback,ms)=>{const item={callback,ms,active:true,unref(){}};timeouts.push(item);return item;},
  clearTimeout:item=>{if(item)item.active=false;}};
 const runtime=startDevelopmentIot({environment:'development',enabled:true,directory,timers,
  getUser:async()=>({userId:'test005'}),logger:{warn(){}},remote:{getStatus:()=>{statusReads++;return {status:'OK',version:'2.2.4',uptime:10};}},
  connect:()=>{
   const c=new EventEmitter();c.sent=[];c.subscribe=(topic,opts,callback)=>callback(null,[{qos:1}]);
   c.publish=(topic,body,opts,callback)=>{c.sent.push(JSON.parse(body));if(sockets.length>1 || !topic.endsWith('/response'))callback();};
   c.end=()=>{};c.stream={destroy(){}};sockets.push(c);queueMicrotask(()=>c.emit('connect'));return c;
  }});
 t.after(()=>runtime.stop());await wait(10);
 const command={version:'1.0',requestId:randomUUID(),deviceId,command:'GET_STATUS',payload:{},issuedAt:Date.now(),expiresAt:Date.now()+60000};
 sockets[0].emit('message',`model/dev/devices/${deviceId}/command`,Buffer.from(JSON.stringify(command)),{retain:false});await wait(10);
 const publishTimeout=timeouts.find(item=>item.active && item.ms===10000);assert.ok(publishTimeout);
 publishTimeout.active=false;publishTimeout.callback();await wait(10);assert.equal(runtime.status().status,'RETRY_WAIT');
 const retry=timeouts.find(item=>item.active && item.ms<3000);retry.active=false;retry.callback();await wait(10);
 assert.equal(runtime.status().connected,true);assert.equal(statusReads,1);
 assert.ok(sockets[1].sent.some(result=>result.requestId===command.requestId && result.status==='SUCCESS'));
 const records=JSON.parse(fs.readFileSync(path.join(directory,'commands',deviceId,'remote-journal.json'),'utf8'));
 assert.equal(records[command.requestId].pending,false);
});
