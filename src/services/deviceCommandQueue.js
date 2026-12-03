const {taggedError}=require('./remoteDiagnostics');
const devices=['CUP','ICE','DRINK'];
function createDeviceCommandQueue({now=Date.now,maxPending=20,onIdle=()=>{}}={}){
    const pending=[],active=new Map();
    let sequence=0,pumping=false,admission=Promise.resolve();
    const fail=code=>taggedError(code,{checkStep:'DEVICE_QUEUE'});
    const overlap=(a,b)=>a.some(key=>b.includes(key));
    function clear(job){clearTimeout(job.timer);job.signal?.removeEventListener('abort',job.abort);}
    function reject(job,code){clear(job);job.reject(fail(code));}
    function pump(){
        if(pumping)return;pumping=true;
        try{
            for(let i=0;i<pending.length;){
                const job=pending[i];
                if(job.expiresAt<=now()){pending.splice(i,1);reject(job,'COMMAND_EXPIRED');continue;}
                if([...active.values()].some(other=>overlap(job.keys,other.keys)) || pending.slice(0,i).some(other=>overlap(job.keys,other.keys))){i++;continue;}
                pending.splice(i,1);clear(job);active.set(job.id,job);
                void Promise.resolve().then(job.work).then(job.resolve,error=>{
                    job.reject(error);
                }).finally(()=>{
                    active.delete(job.id);pump();
                    if(!active.size && !pending.length)try{onIdle();}catch{}
                });
            }
        }finally{pumping=false;}
    }
    function run({keys,work,expiresAt=now()+60000,queue=true,onQueued=()=>{},signal}){
        if(!Array.isArray(keys) || !keys.length || keys.some(key=>!devices.includes(key)) || typeof work!=='function')return Promise.reject(fail('REMOTE_VALIDATION_FAILED'));
        keys=[...new Set(keys)];
        const waiting=[...active.values(),...pending].some(job=>overlap(keys,job.keys));
        if(waiting && !queue)return Promise.reject(fail('REMOTE_MACHINE_BUSY'));
        if(pending.length>=maxPending)return Promise.reject(fail('DEVICE_QUEUE_FULL'));
        if(!Number.isFinite(expiresAt) || expiresAt<=now())return Promise.reject(fail('COMMAND_EXPIRED'));
        if(signal?.aborted)return Promise.reject(fail('COMMAND_EXPIRED'));
        return new Promise((resolve,rejectPromise)=>{
            const job={id:++sequence,keys,work,expiresAt,resolve,reject:rejectPromise,signal};
            job.abort=()=>{const i=pending.indexOf(job);if(i>=0){pending.splice(i,1);reject(job,'COMMAND_EXPIRED');pump();}};
            signal?.addEventListener('abort',job.abort,{once:true});
            job.timer=setTimeout(()=>{const i=pending.indexOf(job);if(i>=0){pending.splice(i,1);reject(job,'COMMAND_EXPIRED');pump();if(!active.size && !pending.length)try{onIdle();}catch{}}},Math.min(2147483647,expiresAt-now()));
            job.timer.unref?.();pending.push(job);
            if(waiting)try{onQueued();}catch{}
            pump();
        });
    }
    return {run,prepare:work=>{const result=admission.then(work);admission=result.catch(()=>{});return result;},isRunning:key=>[...active.values()].some(job=>job.keys.includes(key)),
        status:()=>Object.fromEntries(devices.map(key=>[key,[...active.values()].some(job=>job.keys.includes(key))?'BUSY':pending.some(job=>job.keys.includes(key))?'QUEUED':'IDLE'])),
        hasWork:()=>active.size>0 || pending.length>0};
}
const deviceCommandQueue=createDeviceCommandQueue({onIdle:()=>require('./events').emit('order-update',{status:'completed',message:'원격 조작이 완료되었습니다.'})});
module.exports={createDeviceCommandQueue,deviceCommandQueue};
