const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
// Bounded, isolated progress journal. A failed write/send must never fail a sale.
function createProgressOutbox({directory,deviceId,userId,now=Date.now}){
    const file=path.join(directory,'progress-outbox.json');
    let rows=[];
    const sent=new Map();
    try{const saved=JSON.parse(fs.readFileSync(file,'utf8'));if(Array.isArray(saved))rows=saved;}catch{}
    const live=r=>r && r.deviceId===deviceId && r.userId===userId && Number.isSafeInteger(r.ttl) && r.ttl>Math.floor(now()/1000);
    rows=rows.filter(live).slice(-2000);
    function save(){try{fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(rows),{mode:0o600});fs.renameSync(file+'.tmp',file);}catch{}}
    return {
        add(command,event,sequence){
            try{
                const ttl=Math.floor(command.issuedAt/1000)+604800;
                if(ttl<=Math.floor(now()/1000))return;
                const row={version:'1.0',eventType:'PROGRESS',deviceId,userId,requestId:command.requestId,
                    command:command.command,eventId:randomUUID(),sequence,timestamp:now(),simulated:false,
                    stage:event.stage,status:event.status,details:event.details || {},ttl};
                rows=rows.filter(live);if(rows.length>=2000)return;
                rows.push(row);save();
            }catch{}
        },
        pending(){rows=rows.filter(live);return rows.filter(r=>(sent.get(r.eventId) || 0)<=now()).slice(0,25);},
        markSent(event){sent.set(event.eventId,now()+10000);},
        acknowledge(event){rows=rows.filter(r=>!(r.eventId===event.eventId && r.requestId===event.requestId && r.sequence===event.sequence));sent.delete(event.eventId);save();}
    };
}
module.exports={createProgressOutbox};
