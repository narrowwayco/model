const {randomUUID}=require('node:crypto');
// First physical validation is enabled for development machines only.
// This is independent of the simulator launcher and its virtual COM mapping.
const isExtraIceEnabled = (environment = process.env.MODEL_ENV) => environment === 'development';
function createExtraIce({emit,ice,logger,delay=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,offerMs=3000}) {
    let pending;
    function choose({offerId,accept}={}) {
        if(!pending || pending.id!==offerId || typeof accept!=='boolean' || now()>=pending.expiresAt)return false;
        const p=pending;pending=null;p.resolve(accept);return true;
    }
    async function offer(context) {
        if(pending)throw Error('Extra ice offer already active');
        const id=randomUUID(),expiresAt=now()+offerMs;
        logger.info(`[EXTRA ICE] OFFER menuId=${context.menuId} cup=${context.cupIndex}/${context.totalCups} id=${id}`);
        const accepted=await new Promise(resolve=>{
            const timer=setTimeout(()=>{if(pending?.id===id){pending=null;resolve(false);}},offerMs);
            pending={id,expiresAt,resolve:value=>{clearTimeout(timer);resolve(value);}};
            try{emit({...context,status:'extraIceOffer',offerId:id,time:offerMs/1000,expiresAt,message:'얼음을 추가로 받으시겠어요?'});}
            catch(error){clearTimeout(timer);pending=null;resolve(false);logger.warn('[EXTRA ICE] Display unavailable');}
        });
        if(!accepted){logger.info(`[EXTRA ICE] SKIPPED id=${id}`);emit({...context,status:'extraIceClosed',offerId:id});return;}
        emit({...context,status:'extraIceRunning',offerId:id,message:'컵을 제빙기 투출구에 대주세요. 얼음을 추가합니다.'});
        logger.info(`[EXTRA ICE] START id=${id} configuredSeconds=3 waterSeconds=0`);
        try{
            await ice.sendIceTimePacket('3');
            // Existing module rejects numeric zero; string zero is its supported input.
            await ice.sendWaterTimePacket('0');
            const started=now();
            try{await ice.sendIceRunPacket();await delay(Math.max(0,3000-(now()-started)));}
            finally{await ice.sendIceStopPacket();logger.info(`[EXTRA ICE] STOP_SENT id=${id} elapsedMs=${now()-started}`);}
        }finally{emit({...context,status:'extraIceClosed',offerId:id});}
    }
    return {offer,choose};
}
let instance;
module.exports={createExtraIce,isExtraIceEnabled,setInstance:value=>{instance=value;},choose:value=>instance?.choose(value)??false};
