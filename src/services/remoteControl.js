// Shared entry for existing HTTP and MQTT. No payment or serial module imports.
function createRemoteControl({ getWindow, getVersion, getUptime = process.uptime, manufacture,management }) {
    return {
        getStatus() { return { status: 'OK', uptime: getUptime(), version: getVersion(),capabilities:['CUP_ORDER','ICE_ORDER',...(management?require('../iot/managementPayload').managementCommands:[])] }; },
        async manage(command,payload){if(!management)throw Error('MANAGEMENT_UNAVAILABLE');return management.manage(command,payload);},
        async afterResponse(command,payload){return management?.afterResponse(command,payload);},
        async manufacture(command,payload,options){
            if(!manufacture)throw Error('MANUFACTURING_UNAVAILABLE');
            return manufacture(command,payload,options);
        },
        refresh() {
            const win = getWindow();
            if (!win || win.isDestroyed?.() || win.webContents?.isDestroyed?.()) {
                throw new Error('Electron window unavailable');
            }
            win.reload();
            // Reload requested, not proof that rendering or hardware work completed.
            return { operation: 'RELOAD_REQUESTED' };
        },
    };
}
module.exports = { createRemoteControl };
