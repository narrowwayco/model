const {AutomaticEnrollment}=require('./automaticEnrollment');
const {startDevelopmentIot}=require('./runtime');
let controller=null;
function initializeMachineIot(options){
    if(controller)return controller;
    let mqtt=null;
    const startMqtt=()=>{
        mqtt?.stop();
        mqtt=startDevelopmentIot({...options,onVerified:entry=>enrollment.verified(entry)});
    };
    const makeEnrollment=()=>new AutomaticEnrollment({...options,startMqtt,
        isConnected:entry=>mqtt?.status().connected && mqtt.status().registrationId===entry.registrationId});
    let enrollment=makeEnrollment();
    const enabled=options.environment==='development' && options.enabled===true;
    const warn=()=>{try{options.logger?.warn('[IOT] Background enrollment unavailable; local operation retained.');}catch{}};
    const tick=()=>{
        try{
            if(enrollment.manager?.status().status==='ACTIVE')return;
            void Promise.resolve(enrollment.start()).catch(warn);
        }catch{warn();}
    };
    let timer;
    if(enabled){tick();timer=setInterval(tick,30000);timer.unref?.();}
    controller={challenge:body=>enabled?enrollment.challenge(body):Promise.reject(Error('DISABLED')),
        accountChanged(){if(!enabled)return;try{enrollment.stop();mqtt?.stop();enrollment=makeEnrollment();void Promise.resolve(enrollment.start({afterLogin:true})).catch(warn);}catch{warn();}},
        status:()=>({enrollment:enrollment.status(),mqtt:mqtt?.status() || {status:'DISABLED'}}),
        stop(){clearInterval(timer);enrollment.stop();mqtt?.stop();controller=null;}};
    return controller;
}
module.exports={initializeMachineIot,getMachineIot:()=>controller};
