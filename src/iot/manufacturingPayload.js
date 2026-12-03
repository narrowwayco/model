const commands=['ADMIN_ORDER','TEST_DRINK','CUP_ORDER','ICE_ORDER'];
const object=v=>v && typeof v==='object' && !Array.isArray(v);
const scalar=v=>(typeof v==='number' && Number.isFinite(v) && v>=0 && v<=100000)
    || (typeof v==='string' && /^\d{1,6}(?:\.\d{1,6})?$/.test(v) && Number(v)<=100000);
function validateManufacturingPayload(command,payload,userId){
    if(typeof userId!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId))throw Error('INVALID_USER_ID');
    if(!object(payload) || Buffer.byteLength(JSON.stringify(payload))>10000)throw Error('INVALID_MANUFACTURING_PAYLOAD');
    if(command==='CUP_ORDER'){
        if(Object.keys(payload).length!==1 || !['plastic','paper'].includes(payload.cup))throw Error('INVALID_CUP');
    }else if(command==='ICE_ORDER'){
        if(Object.keys(payload).length!==1 || !object(payload.recipe))throw Error('INVALID_ICE_RECIPE');
        const r=payload.recipe;
        if(Object.keys(r).some(key=>!['name','iceTime','waterTime'].includes(key)) || typeof r.name!=='string' || r.name.length>200
            || !scalar(r.iceTime) || !scalar(r.waterTime) || Number(r.iceTime)>120 || Number(r.waterTime)>120
            || Number(r.iceTime)+Number(r.waterTime)>120)throw Error('INVALID_ICE_RECIPE');
    }else if(command==='ADMIN_ORDER'){
        if(Object.keys(payload).some(k=>k!=='orderList') || !Array.isArray(payload.orderList) || !payload.orderList.length || payload.orderList.length>10)throw Error('INVALID_ORDER_LIST');
        let total=0;
        for(const item of payload.orderList){
            if(!object(item) || Object.keys(item).some(k=>!['orderId','userId','menuId','name','count'].includes(k))
                || item.userId!==userId || !Number.isSafeInteger(item.menuId) || item.menuId<0
                || !Number.isInteger(item.count) || item.count<1 || item.count>10
                || typeof item.orderId!=='string' || !item.orderId || item.orderId.length>150
                || typeof item.name!=='string' || item.name.length>200)throw Error('INVALID_ORDER_ITEM');
            total+=item.count;
        }
        if(total>10)throw Error('ORDER_LIMIT_EXCEEDED');
    }else if(command==='TEST_DRINK'){
        if(Object.keys(payload).length!==1 || !object(payload.recipe))throw Error('INVALID_RECIPE');
        const r=payload.recipe;
        if(r.userId!==userId || !Number.isSafeInteger(r.menuId) || r.menuId<0 || typeof r.name!=='string'
            || r.name.length>200 || !Array.isArray(r.items) || !r.items.length || r.items.length>32)throw Error('INVALID_RECIPE');
        for(const item of r.items){
            if(!object(item) || !['coffee','garucha','syrup'].includes(item.type) || (item.no!==undefined && !scalar(item.no))
                || !scalar(item.value1) || !scalar(item.value2) || !scalar(item.value3)
                || (item.value4!==undefined && !scalar(item.value4)))throw Error('INVALID_RECIPE_ITEM');
        }
    }else throw Error('UNSUPPORTED_MANUFACTURING_COMMAND');
    // Preserve number/string types and syrup values; only the existing Service transforms them.
    return structuredClone(payload);
}
module.exports={manufacturingCommands:commands,validateManufacturingPayload};
