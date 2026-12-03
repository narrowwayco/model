// Reuses existing Services; does not add new busy/recovery policies or change local sales.
const {deferredCommands,validateManagementPayload}=require('../iot/managementPayload');
function createRemoteManagement({app,exec,adminUseWash,extractorHome,checkForUpdatesManually,logger}){
    async function execute(command,payload){
        validateManagementPayload(command,payload);
        if(command==='RESTART_APP'){app.relaunch();app.exit(0);}
        else if(command==='SHUTDOWN_APP')app.quit();
        else if(command==='RESTART_PC')await new Promise((resolve,reject)=>exec('shutdown /r /t 3',error=>error?reject(error):resolve()));
        else if(command==='CHECK_UPDATE')await checkForUpdatesManually();
        else if(command==='WASH')await adminUseWash(payload);
        else if(command==='EXTRACTOR_HOME')await extractorHome();
        return {operation:'SERVICE_RETURNED'};
    }
    return {
        async manage(command,payload){
            validateManagementPayload(command,payload);
            if(deferredCommands.includes(command))return {operation:'COMMAND_ACCEPTED'};
            return execute(command,payload);
        },
        async afterResponse(command,payload){
            if(!deferredCommands.includes(command))return;
            try{await execute(command,payload);}catch(error){try{logger?.error(`[IOT] Accepted command execution failed; command=${command}; ${error.message}`);}catch{}}
        },
    };
}
module.exports={createRemoteManagement};
