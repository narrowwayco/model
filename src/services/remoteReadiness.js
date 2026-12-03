const {sanitize,taggedError,write}=require('./remoteDiagnostics');
const screenScript=`(()=>({
    idle:typeof isPaying!=='undefined' && !isPaying && typeof remainingSeconds!=='undefined' && remainingSeconds===0 && typeof orderList!=='undefined' && orderList.length===0,
    screenIsPaying:typeof isPaying==='boolean'?isPaying:null,
    screenRemainingSeconds:typeof remainingSeconds==='number'?remainingSeconds:null,
    screenOrderCount:typeof orderList!=='undefined'?orderList.length:null
}))()`;
function createRemoteReadiness({getWindow,readBoard,logger}){
    return async({requestId='unknown',command='ADMIN_ORDER',screenOnly=false}={})=>{
        const emit=(checkStep,status,details={})=>write(logger,status==='FAILED'?'error':'info',
            {requestId,command,checkStep,status,...sanitize(details)});
        const fail=(reasonCode,details)=>{emit(details.checkStep,'FAILED',{...details,reasonCode});throw taggedError(reasonCode,details);};
        emit('WINDOW','STARTED');
        let win;
        try{win=getWindow();}catch{fail('WINDOW_UNAVAILABLE',{checkStep:'WINDOW'});}
        if(!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed?.())fail('WINDOW_UNAVAILABLE',{checkStep:'WINDOW'});
        emit('WINDOW','SUCCEEDED');
        async function screen(checkStep){
            emit(checkStep,'STARTED');
            let snapshot;
            try{snapshot=await win.webContents.executeJavaScript(screenScript);}catch{fail('RENDERER_QUERY_FAILED',{checkStep});}
            if(!snapshot || typeof snapshot.idle!=='boolean')fail('RENDERER_STATE_INVALID',{checkStep});
            const details={...sanitize(snapshot),checkStep};
            if(!snapshot.idle)fail('LOCAL_ORDER_BUSY',details);
            emit(checkStep,'SUCCEEDED',details);
        }
        await screen('SCREEN_INITIAL');
        for(let i=0;!screenOnly && i<3;i++){
            const base={checkStep:'PCB_STATE',sampleIndex:i+1};
            emit('PCB_STATE','STARTED',base);
            let fresh;
            try{fresh=await readBoard();}catch{fail('SERIAL_READ_FAILED',base);}
            if(!fresh)fail('SERIAL_RESPONSE_MISSING',base);
            const details={...base,...sanitize({responseLength:fresh._length,
                boardOperationState:fresh.autoOperationState,
                boardState:fresh.autoOperationState==='정지'?'STOPPED':fresh.autoOperationState?'NOT_STOPPED':'UNKNOWN'})};
            // Preserve the original readiness conditions and three-read sequence.
            if(fresh._length<41)fail('SERIAL_RESPONSE_TOO_SHORT',details);
            if(fresh.autoOperationState!=='정지')fail('MACHINE_NOT_IDLE',details);
            emit('PCB_STATE','SUCCEEDED',details);
        }
        await screen('SCREEN_RECHECK');
    };
}
module.exports={createRemoteReadiness};
