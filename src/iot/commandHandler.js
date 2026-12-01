const fs=require('fs');const path=require('path');const {createHash}=require('crypto');
const {manufacturingCommands,validateManufacturingPayload}=require('./manufacturingPayload');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const stable=v=>JSON.stringify(v,(_,value)=>value && typeof value==='object' && !Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value);
function createCommandHandler({directory,deviceId,userId,remote,now=Date.now}){
 fs.mkdirSync(directory,{recursive:true});
 const file=path.join(directory,'remote-journal.json'),inFlight=new Set();
 const records=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
 if(!records || Array.isArray(records) || typeof records!=='object')throw Error('INVALID_JOURNAL');
 function save(){const fd=fs.openSync(file+'.tmp','w',0o600);try{fs.writeFileSync(fd,JSON.stringify(records));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(file+'.tmp',file);}
 const response=(input,status,result)=>({version:'1.0',requestId:input.requestId,deviceId,command:input.command,status,timestamp:now(),simulated:false,...(result?{result}:{})});
 function prepare(input,{retained=false}={}){
  if(retained || !input || input.version!=='1.0' || input.deviceId!==deviceId || !uuid.test(input.requestId || '')
   || !['GET_STATUS','REFRESH_ORDER',...manufacturingCommands].includes(input.command)
   || !input.payload || Array.isArray(input.payload) || typeof input.payload!=='object'
   || Object.keys(input).some(k=>!['version','requestId','deviceId','command','issuedAt','expiresAt','payload'].includes(k))
   || !Number.isSafeInteger(input.issuedAt) || !Number.isSafeInteger(input.expiresAt) || input.issuedAt>now()+5000
   || input.expiresAt<=input.issuedAt || input.expiresAt-input.issuedAt>300000)throw Error('INVALID_COMMAND');
  if(manufacturingCommands.includes(input.command))validateManufacturingPayload(input.command,input.payload,userId);
  else if(Object.keys(input.payload).length)throw Error('INVALID_PAYLOAD');
  const digest=createHash('sha256').update(stable([input.version,input.deviceId,input.command,input.issuedAt,input.expiresAt,input.payload])).digest('hex');
  const previous=records[input.requestId];
  // Existing journals from status-only builds used native JSON serialization.
  const legacyDigest=createHash('sha256').update(JSON.stringify([input.version,input.deviceId,input.command,input.issuedAt,input.expiresAt,input.payload])).digest('hex');
  if(previous){
   if(previous.digest!==digest && previous.digest!==legacyDigest)throw Error('REQUEST_ID_CONFLICT');
   if(inFlight.has(input.requestId))return {duplicate:true,result:null};
   previous.pending=true;save();return {duplicate:true,result:previous.response || response(input,'RESULT_UNKNOWN')};
  }
  if(Object.keys(records).length>=5000)throw Error('JOURNAL_FULL');
  records[input.requestId]={digest,pending:true,response:response(input,input.expiresAt<=now()?'EXPIRED':'RESULT_UNKNOWN')};
  save();
  if(input.expiresAt<=now())return {duplicate:true,result:records[input.requestId].response};
  return {duplicate:false};
 }
 function complete(input,data){
  const reserved=records[input.requestId].response;
  records[input.requestId].response=data;
  try{save();}catch(error){records[input.requestId].response=reserved;throw error;}
  return data;
 }
 return {
  pending(){return Object.entries(records).filter(([id,r])=>r.pending && r.response && !inFlight.has(id)).map(([,r])=>r.response);},
  acknowledge(result){const entry=records[result.requestId];if(entry?.response?.timestamp===result.timestamp && entry.response.status===result.status){entry.pending=false;save();}},
  handle(input,options){
   if(manufacturingCommands.includes(input?.command))throw Error('ASYNC_MANUFACTURING_REQUIRED');
   const prepared=prepare(input,options);if(prepared.duplicate)return prepared.result;
   let result;try{const data=input.command==='GET_STATUS'?remote.getStatus():remote.refresh();result=response(input,'SUCCESS',{deviceId,simulated:false,...data});}catch{result=response(input,'FAILED');}
   return complete(input,result);
  },
  async handleAsync(input,options){
   const prepared=prepare(input,options);if(prepared.duplicate)return prepared.result;
   inFlight.add(input.requestId);
   try{
    let result;
    try{
     if(input.expiresAt<=now())return complete(input,response(input,'EXPIRED'));
     const data=manufacturingCommands.includes(input.command)?await remote.manufacture(input.command,structuredClone(input.payload),{expiresAt:input.expiresAt}):
      input.command==='GET_STATUS'?remote.getStatus():remote.refresh();
     result=response(input,'SUCCESS',{deviceId,simulated:false,...data});
    }catch{result=response(input,'FAILED');}
    return complete(input,result);
   }finally{inFlight.delete(input.requestId);}
  }
 };
}
module.exports={createCommandHandler};
