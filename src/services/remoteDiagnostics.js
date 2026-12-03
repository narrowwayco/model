const reasons=new Set(['WINDOW_UNAVAILABLE','RENDERER_QUERY_FAILED','RENDERER_STATE_INVALID','LOCAL_ORDER_BUSY',
    'SERIAL_READ_FAILED','SERIAL_RESPONSE_MISSING','SERIAL_RESPONSE_TOO_SHORT','MACHINE_NOT_IDLE',
    'REMOTE_MACHINE_BUSY','COMMAND_EXPIRED','REMOTE_VALIDATION_FAILED','REMOTE_OPERATION_FAILED',
    'DEVICE_RECOVERY_REQUIRED','DEVICE_QUEUE_FULL','ACCOUNT_CHANGED']);
const steps=new Set(['WINDOW','SCREEN_INITIAL','PCB_STATE','SCREEN_RECHECK','REMOTE_LOCK','VALIDATION','DEADLINE','STOP_POLLING','MANUFACTURE','START_POLLING','COMMAND','DEVICE_QUEUE']);
function sanitize(input={}){
    const output={};
    if(reasons.has(input.reasonCode))output.reasonCode=input.reasonCode;
    if(steps.has(input.checkStep))output.checkStep=input.checkStep;
    for(const name of ['sampleIndex','responseLength','screenRemainingSeconds','screenOrderCount']){
        if(Number.isSafeInteger(input[name]) && input[name]>=0 && input[name]<=86400)output[name]=input[name];
    }
    if(typeof input.screenIsPaying==='boolean')output.screenIsPaying=input.screenIsPaying;
    if(['STOPPED','NOT_STOPPED','UNKNOWN'].includes(input.boardState))output.boardState=input.boardState;
    if(['정지','커피','가루차','시럽','세척 중','알 수 없음'].includes(input.boardOperationState))output.boardOperationState=input.boardOperationState;
    return output;
}
function failure(error,checkStep='COMMAND'){
    return {...sanitize({reasonCode:reasons.has(error?.message)?error.message:'REMOTE_OPERATION_FAILED',checkStep}),...sanitize(error?.remoteDiagnostic)};
}
function taggedError(reasonCode,details){const error=Error(reasonCode);error.remoteDiagnostic=sanitize({...details,reasonCode});return error;}
function write(logger,level,data){try{logger?.[level]?.(`[IOT][DIAGNOSTIC] ${JSON.stringify(data)}`);}catch{}}
module.exports={sanitize,failure,taggedError,write};
