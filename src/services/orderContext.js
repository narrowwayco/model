const {AsyncLocalStorage}=require('node:async_hooks');
const storage=new AsyncLocalStorage(),local={name:''};
module.exports={get name(){return (storage.getStore() || local).name;},set name(value){(storage.getStore() || local).name=value;},run:work=>storage.run({name:''},work)};
