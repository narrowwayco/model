const {test}=require('node:test');const assert=require('node:assert/strict');
const {createDevelopmentLogin}=require('../src/iot/developmentLogin');
test('development login saves authenticated config without password and never returns token',async()=>{
 let saved,notified=0;
 const login=createDevelopmentLogin({saveUser:async user=>{saved=user;},onAuthenticated:()=>notified++,request:async(url,options)=>{
  assert.equal(url,'https://w3e145ynx4.execute-api.ap-northeast-2.amazonaws.com/model_user_setting?func=machine-login');
  assert.equal(options.redirect,'error');assert.equal(JSON.parse(options.body).userId,'model0001');
  return {ok:true,status:200,json:async()=>({success:true,user:{userId:'model0001',password:'must-not-save',passwordHash:'must-not-save'},machineToken:'test.token.signature'})};
 }});
 const result=await login({userId:'model0001',password:'local-test-only'});
 assert.equal(result.status,200);assert.equal(saved.machineToken,'test.token.signature');assert.equal(saved.password,undefined);assert.equal(saved.passwordHash,undefined);
 assert.equal(result.body.machineToken,undefined);assert.equal(notified,1);
});
test('failed and mismatched login do not alter config or enrollment',async()=>{
 let changed=false;
 const make=request=>createDevelopmentLogin({saveUser:async()=>{changed=true;},onAuthenticated:()=>{changed=true;},request});
 assert.equal((await make(async()=>({ok:false,status:401}))({userId:'model0000',password:'wrong'})).status,401);
 const mismatch=make(async()=>({ok:true,status:200,json:async()=>({success:true,user:{userId:'other'},machineToken:'a.b.c'})}));
 assert.equal((await mismatch({userId:'model0000',password:'test'})).status,502);assert.equal(changed,false);
});
test('invalid input and repeated attempts are rejected',async()=>{
 let calls=0;const login=createDevelopmentLogin({saveUser:async()=>{},onAuthenticated:()=>{},request:async()=>{calls++;return {ok:false,status:401};}});
 assert.equal((await login({userId:'../bad',password:'x'})).status,400);assert.equal(calls,0);
 for(let i=0;i<10;i++)await login({userId:'model0000',password:'test'});
 assert.equal((await login({userId:'model0000',password:'test'})).status,429);assert.equal(calls,10);
});
