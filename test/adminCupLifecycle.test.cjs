const {test}=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'),{join}=require('node:path'),vm=require('node:vm');
function fixture({timeout=false,readFailure=false}={}){
 const events=[],sent=[];let reads=0,commandSent=false;
 class Cup{
  async getCupInfo(){reads++;if(readFailure && reads>2)throw Error('READ_FAILED');const motor=commandSent && timeout?1:0;return {paperCup:{motorActive:motor},plasticCup:{motorActive:motor}};}
  async getPaperCupUsage(){commandSent=true;sent.push('PA');}
  async getPlasticCupUsage(){commandSent=true;sent.push('PL');}
  async stopCupMotor(){sent.push('STOP');}
 }
 const output={exports:{}};
 const requireStub=id=>{
  if(id==='../logger')return {info(){},error(){},warn(){}};
  if(id==='../aws/lambda/menu')return {getAllMenusForMachine(){}};
  if(id==='../util/store')return {getUser(){}};
  if(id==='../serial/serialCommManager')return {};
  if(id==='../serial/portProcesses/CupModule')return Cup;
  if(['../serial/portProcesses/IceModule','../serial/portProcesses/OrderModule','./serialDataManager'].includes(id))return class {};
  if(id==='./events')return {emit:(name,data)=>events.push({...data})};
  if(id==='./remoteProgress')return {report(){},menu(){}};
  if(id==='./orderContext')return {name:''};
  throw Error('Unexpected dependency '+id);
 };
 // Evaluate the actual CUP function only; do not run unrelated module startup code.
 const file=readFileSync(join(__dirname,'../src/services/serialOrderManager.js'),'utf8');
 const source="const log=require('../logger'),Cup=new (require('../serial/portProcesses/CupModule'))(),eventEmitter=require('./events'),orderContext=require('./orderContext');\n"+
  file.slice(file.indexOf('const adminCupOrder ='),file.indexOf('const adminIceOrder ='))+'\nmodule.exports={adminCupOrder};';
 vm.runInNewContext(source,{require:requireStub,module:output,console,setTimeout:callback=>queueMicrotask(callback)});
 return {service:output.exports.adminCupOrder,events,sent};
}
test('admin cup completion event is not emitted at command submission, and normal motor checks finish once',async()=>{
 const f=fixture();const result=f.service({cup:'paper',name:'test',menuId:1});
 assert.ok(!f.events.some(event=>event.status==='completed'));
 await result;assert.deepEqual(f.sent,['PA','STOP']);assert.ok(f.events.some(event=>event.status==='completed'));
});
test('admin cup timeout and subsequent poll exceptions reject instead of freeing queue as success',async()=>{
 const f=fixture({timeout:true});await assert.rejects(f.service({cup:'paper',name:'test',menuId:1}),/CUP_TIMEOUT/);assert.ok(f.sent.includes('STOP'));
 const broken=fixture({readFailure:true});await assert.rejects(broken.service({cup:'paper',name:'test',menuId:1}),/READ_FAILED/);
});
