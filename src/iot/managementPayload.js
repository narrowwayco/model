const managementCommands=['RESTART_APP','SHUTDOWN_APP','RESTART_PC','CHECK_UPDATE','WASH','EXTRACTOR_HOME'];
const deferredCommands=['RESTART_APP','SHUTDOWN_APP','RESTART_PC','CHECK_UPDATE'];
function validateManagementPayload(command,payload){
    if(!managementCommands.includes(command) || !payload || typeof payload!=='object' || Array.isArray(payload))throw Error('INVALID_MANAGEMENT_PAYLOAD');
    if(command==='WASH'){
        if(Object.keys(payload).length!==1 || !Array.isArray(payload.data) || !payload.data.length || payload.data.length>32)throw Error('INVALID_WASH_DATA');
        for(const item of payload.data){
            if(!item || typeof item!=='object' || Array.isArray(item) || Object.keys(item).some(k=>!['type','value1'].includes(k))
                || !['coffee','garucha','syrup'].includes(item.type))throw Error('INVALID_WASH_DATA');
            if(item.type!=='coffee' && !['1','2','3','4','5','6'].includes(String(item.value1)))throw Error('INVALID_WASH_CHANNEL');
            if(item.type==='syrup' && String(item.value1)==='4')throw Error('INVALID_WASH_CHANNEL');
        }
    }else if(Object.keys(payload).length)throw Error('INVALID_MANAGEMENT_PAYLOAD');
    return structuredClone(payload);
}
module.exports={managementCommands,deferredCommands,validateManagementPayload};
