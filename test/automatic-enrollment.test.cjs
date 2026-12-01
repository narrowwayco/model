const {test}=require('node:test');const assert=require('node:assert/strict');
const {AutomaticEnrollment}=require('../src/iot/automaticEnrollment');
const fs=require('fs');const path=require('path');
test('packaged GUI diagnostics do not use a terminal pipe',()=>{
 const script=fs.readFileSync(path.join(__dirname,'../scripts/iot-desktop-check.cjs'),'utf8');
 assert.doesNotMatch(script,/console\.(?:log|warn|error)\s*\(/);
 assert.match(script,/desktop-check\.log/);
});
function fixture(){const a=new AutomaticEnrollment({getUser:async()=>({userId:'model0002'})});a.pending={userId:'model0002',installationId:'test-id',csrHash:'a'.repeat(64),nonce:'b'.repeat(64)};return a;}
test('only current locally pending tunnel challenge is accepted',async()=>{
 const a=fixture();await assert.rejects(()=>a.challenge({...a.pending,nonce:'other',token:'a.b.c'}));
 await assert.rejects(()=>a.challenge({...a.pending,userId:'other',token:'a.b.c'}));
 assert.deepEqual(await a.challenge({...a.pending,token:'a.b.c'}),{accepted:true});
 assert.equal(a.status().token,undefined);
});
test('unsolicited, stopped or changed-account challenges cannot register',async()=>{
 const a=fixture();const body={...a.pending,token:'a.b.c'};
 a.getUser=async()=>({userId:'model0001'});await assert.rejects(()=>a.challenge(body));
 const b=fixture();b.stop();await assert.rejects(()=>b.challenge(body));
 const c=fixture();c.pending=null;await assert.rejects(()=>c.challenge(body));
});
function routingFixture({existing=false,machineToken}={}){
 let starts=0,prepared=0;const calls=[];
 const entry={registrationId:'existing-id',userId:'model0002'};
 class Store{
  constructor(){this.registration={active:existing?entry:null,candidate:null,retirements:[]};}
  selectAccount(){}
  connectionRegistration(){return this.registration.active;}
  loadRegisteredForConnection(){return {};}
  async prepareEnrollment(){prepared++;return {installationId:'test-installation',csr:'public-csr'};}
 }
 class Manager{
  constructor({auth,onRegistered}){this.auth=auth;this.onRegistered=onRegistered;}
  async start(){await this.auth.provision({installationId:'test-installation',csr:'public-csr'});this.onRegistered();}
  status(){return {status:'CERTIFICATE_SAVED'};}
 }
 const a=new AutomaticEnrollment({getUser:async()=>({userId:'model0002',machineToken}),startMqtt:()=>starts++,
  loadModules:async()=>({CredentialStore:Store,EnrollmentManager:Manager}),request:async(url,options)=>{
   calls.push(url);
   if(url.includes('func=bootstrap'))await a.challenge({...JSON.parse(options.body),token:'tunnel.grant.signature'});
   else assert.equal(options.headers.Authorization,`Bearer ${machineToken || 'tunnel.grant.signature'}`);
   return {ok:true,json:async()=>({success:true})};
  }});
 return {a,calls,starts:()=>starts,prepared:()=>prepared};
}
test('valid existing certificate reconnects without login API, bootstrap or new keys',async()=>{
 const f=routingFixture({existing:true});await f.a.start();await f.a.start();
 assert.equal(f.calls.length,0);assert.equal(f.prepared(),0);assert.equal(f.starts(),1);
 assert.equal(f.a.state.route,'EXISTING_CERTIFICATE');
});
test('authenticated login provisions without any tunnel request',async()=>{
 const f=routingFixture({machineToken:'login.token.signature'});await f.a.start({afterLogin:true});
 assert.equal(f.calls.length,1);assert.ok(!f.calls[0].includes('bootstrap'));assert.equal(f.a.state.route,'MACHINE_TOKEN');
});
test('legacy account without token uses tunnel bootstrap before provisioning',async()=>{
 const f=routingFixture();await f.a.start();
 assert.equal(f.calls.length,2);assert.ok(f.calls[0].includes('func=bootstrap'));assert.equal(f.a.state.route,'TUNNEL_BOOTSTRAP');
});
