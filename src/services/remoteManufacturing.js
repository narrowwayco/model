const {createDeviceCommandQueue}=require('./deviceCommandQueue');
function createRemoteManufacturing({getUser,assertReady,stopPolling,startPolling,startOrder,adminDrinkOrder,adminCupOrder,adminIceOrder,coordinator=createDeviceCommandQueue()}){
    return async(command,payload,{expiresAt=Infinity,onProgress=()=>{},requestId,signal}={})=>{
        const diagnostics=require('./remoteDiagnostics');
        const user=await getUser();
        const {validateManufacturingPayload}=require('../iot/manufacturingPayload');
        const data=validateManufacturingPayload(command,payload,user?.userId);
        const keys=command==='ADMIN_ORDER'?['CUP','ICE','DRINK']:command==='CUP_ORDER'?['CUP']:command==='ICE_ORDER'?['ICE']:['DRINK'];
        if(command!=='ADMIN_ORDER')await coordinator.prepare(()=>assertReady({requestId,command,screenOnly:true}));
        return coordinator.run({keys,signal,expiresAt:Number.isFinite(expiresAt)?expiresAt:Date.now()+60000,queue:command!=='ADMIN_ORDER',
            onQueued:()=>onProgress({stage:'DEVICE_QUEUED',status:'WAITING',details:{device:keys[0]}}),
            work:async()=>{
                let checkStep='VALIDATION';
                try{
                    if((await getUser())?.userId!==user.userId)throw diagnostics.taggedError('ACCOUNT_CHANGED',{checkStep:'VALIDATION'});
                    await coordinator.prepare(()=>assertReady({requestId,command,screenOnly:!keys.includes('DRINK') && coordinator.isRunning('DRINK')}));
                    checkStep='DEADLINE';if(Date.now()>=expiresAt)throw Error('COMMAND_EXPIRED');
                    const usesBoard=keys.includes('DRINK');
                    if(usesBoard){checkStep='STOP_POLLING';await stopPolling();}
                    try{
                        await require('./orderContext').run(()=>require('./remoteProgress').run(onProgress,async()=>{
                            checkStep='MANUFACTURE';
                            require('./remoteProgress').report('MANUFACTURING_STARTED');
                            try{
                                if(command==='ADMIN_ORDER')await startOrder(data);
                                else if(command==='CUP_ORDER'){
                                    require('./remoteProgress').report('CUP_DISPENSING');
                                    await adminCupOrder({cup:data.cup,name:'원격 컵 투출',menuId:0});
                                    require('./remoteProgress').report('CUP_MOTOR_STOPPED','SUCCEEDED');
                                }else if(command==='ICE_ORDER'){
                                    require('./remoteProgress').report('ICE_DISPENSING');
                                    await adminIceOrder(data.recipe);
                                    require('./remoteProgress').report('ICE_RETURNED','SUCCEEDED');
                                }else await adminDrinkOrder(data.recipe);
                            }catch(error){
                                if(error && !error.remoteDiagnostic)error.remoteDiagnostic=diagnostics.failure(error,checkStep);
                                require('./remoteProgress').report('FAILED','FAILED',diagnostics.failure(error,checkStep));throw error;
                            }
                        }));
                    }finally{if(usesBoard){checkStep='START_POLLING';await startPolling();}}
                    return {operation:'SERVICE_RETURNED'};
                }catch(error){
                    if(error && !error.remoteDiagnostic)error.remoteDiagnostic=diagnostics.failure(error,checkStep);
                    throw error;
                }
            }});
    };
}
module.exports={createRemoteManufacturing};
