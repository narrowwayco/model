// Observability only: never changes serial actions or propagates logging failures.
const {AsyncLocalStorage}=require('node:async_hooks');
const storage=new AsyncLocalStorage();
function report(stage,status='STARTED',details={}){
    const context=storage.getStore();
    if(!context)return;
    try{context.emit({stage,status,details:{...context.menu,...details}});}catch{}
}
function menu(value){const context=storage.getStore();if(context)context.menu={...value};}
function run(emit,work){return storage.run({emit,menu:{}},work);}
module.exports={report,menu,run};
