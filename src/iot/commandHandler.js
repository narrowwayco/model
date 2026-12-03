const fs=require('fs');const path=require('path');const {createHash}=require('crypto');
const {manufacturingCommands,validateManufacturingPayload}=require('./manufacturingPayload');
const {managementCommands,deferredCommands,validateManagementPayload}=require('./managementPayload');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const stable=v=>JSON.stringify(v,(_,value)=>value && typeof value==='object' && !Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value);
function createCommandHandler({directory,deviceId,userId,remote,now=Date.now,onProgress=()=>{},logger}){
 fs.mkdirSync(directory,{recursive:true});
 const file=path.join(directory,'remote-journal.json'),inFlight=new Set(),afterResponses=new Map();
 const records=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
 if(!records || Array.isArray(records) || typeof records!=='object')throw Error('INVALID_JOURNAL');
 function save(){const fd=fs.openSync(file+'.tmp','w',0o600);try{fs.writeFileSync(fd,JSON.stringify(records));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(file+'.tmp',file);}
 const response=(input,status,result)=>({version:'1.0',requestId:input.requestId,deviceId,command:input.command,status,timestamp:now(),simulated:false,...(result?{result}:{})});
 function prepare(input,{retained=false}={}){
  if(retained || !input || input.version!=='1.0' || input.deviceId!==deviceId || !uuid.test(input.requestId || '')
   || !['GET_STATUS','REFRESH_ORDER',...manufacturingCommands,...managementCommands].includes(input.command)
   || !input.payload || Array.isArray(input.payload) || typeof input.payload!=='object'
   || Object.keys(input).some(k=>!['version','requestId','deviceId','command','issuedAt','expiresAt','payload'].includes(k))
   || !Number.isSafeInteger(input.issuedAt) || !Number.isSafeInteger(input.expiresAt) || input.issuedAt>now()+5000
   || input.expiresAt<=input.issuedAt || input.expiresAt-input.issuedAt>300000)throw Error('INVALID_COMMAND');
  if(manufacturingCommands.includes(input.command))validateManufacturingPayload(input.command,input.payload,userId);
  else if(managementCommands.includes(input.command))validateManagementPayload(input.command,input.payload);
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
  // Read-only probes must not consume the physical-command dedup journal forever.
  // Keep them through expiry plus ten minutes, including uncertain result delivery.
  // Never prune physical/refresh entries or any operation still in flight.
  for(const [id,record] of Object.entries(records)){
   if(record.response?.command==='GET_STATUS' && !inFlight.has(id)
    && Math.max(record.expiresAt || 0,(record.response.timestamp || 0)+300000)+600000<now())delete records[id];
  }
  if(Object.keys(records).length>=5000)throw Error('JOURNAL_FULL');
  records[input.requestId]={digest,expiresAt:input.expiresAt,pending:true,response:response(input,input.expiresAt<=now()?'EXPIRED':'RESULT_UNKNOWN')};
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
  acknowledge(result){const entry=records[result.requestId];if(entry?.response?.timestamp===result.timestamp && entry.response.status===result.status){entry.pending=false;save();
   const action=afterResponses.get(result.requestId);afterResponses.delete(result.requestId);
   if(action)void Promise.resolve().then(action).catch(()=>{try{logger?.warn('[IOT] Accepted action failed; no automatic replay.');}catch{}});
  }},
  handle(input,options){
   if([...manufacturingCommands,...managementCommands].includes(input?.command))throw Error('ASYNC_MANUFACTURING_REQUIRED');
   const prepared=prepare(input,options);if(prepared.duplicate)return prepared.result;
   let result;try{const data=input.command==='GET_STATUS'?remote.getStatus():remote.refresh();result=response(input,'SUCCESS',{deviceId,simulated:false,...data});}catch{result=response(input,'FAILED');}
   return complete(input,result);
  },
  async handleAsync(input,options){
   const prepared=prepare(input,options);if(prepared.duplicate)return prepared.result;
   inFlight.add(input.requestId);
   let sequence=0;
   let reportedFailure=false;
   const progress=event=>{if(event.stage==='FAILED'){if(reportedFailure)return;reportedFailure=true;}try{onProgress(input,event,++sequence);}catch{}};
   if(input.command!=='GET_STATUS')progress({stage:'COMMAND_RECEIVED',status:'STARTED'});
   try{
    let result;
    try{
     if(input.expiresAt<=now())return complete(input,response(input,'EXPIRED'));
     const data=manufacturingCommands.includes(input.command)?await remote.manufacture(input.command,structuredClone(input.payload),{expiresAt:input.expiresAt,onProgress:progress,requestId:input.requestId}):
      managementCommands.includes(input.command)?await remote.manage(input.command,structuredClone(input.payload)):
      input.command==='GET_STATUS'?remote.getStatus():remote.refresh();
     result=response(input,'SUCCESS',{deviceId,simulated:false,...data});
     if(input.command!=='GET_STATUS')progress({stage:deferredCommands.includes(input.command)?'COMMAND_ACCEPTED':'SERVICE_RETURNED',status:'SUCCEEDED'});
    }catch(error){
     const diagnostics=require('../services/remoteDiagnostics'),details=diagnostics.failure(error);
     diagnostics.write(logger,'error',{requestId:input.requestId,command:input.command,status:'FAILED',...details});
     if(input.command!=='GET_STATUS')progress({stage:'FAILED',status:'FAILED',details});result=response(input,'FAILED');
    }
    const completed=complete(input,result);
    if(result.status==='SUCCESS' && deferredCommands.includes(input.command))afterResponses.set(input.requestId,()=>remote.afterResponse(input.command,structuredClone(input.payload)));
    return completed;
   }finally{inFlight.delete(input.requestId);}
  }
 };
}
module.exports={createCommandHandler};
