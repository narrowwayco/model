// Remote transport is optional. A broken/missing IoT module must not abort machine startup.
function startOptionalIot(options,load=()=>require('./controller')) {
    const warn=()=>{try{options.logger?.warn('[IOT] Optional module unavailable; existing machine operation retained.');}catch{}};
    try {
        const controller=load().initializeMachineIot(options);
        return {status:()=>{try{return controller.status();}catch{warn();return {mqtt:{status:'UNAVAILABLE'}};}},
            stop:()=>{try{controller.stop();}catch{warn();}}};
    } catch {warn();return null;}
}
module.exports={startOptionalIot};
