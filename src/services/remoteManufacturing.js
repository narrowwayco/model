function createRemoteManufacturing({getUser,assertReady,stopPolling,startPolling,startOrder,adminDrinkOrder}){
    let busy=false;
    return async(command,payload,{expiresAt=Infinity}={})=>{
        if(busy)throw Error('REMOTE_MACHINE_BUSY');
        busy=true;
        try{
            const user=await getUser();
            const {validateManufacturingPayload}=require('../iot/manufacturingPayload');
            const data=validateManufacturingPayload(command,payload,user?.userId);
            await assertReady();
            if(Date.now()>=expiresAt)throw Error('COMMAND_EXPIRED');
            await stopPolling();
            try{
                if(command==='ADMIN_ORDER')await startOrder(data);
                else await adminDrinkOrder(data.recipe);
            }finally{await startPolling();}
            return {operation:'SERVICE_RETURNED'};
        }finally{busy=false;}
    };
}
module.exports={createRemoteManufacturing};
