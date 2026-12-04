const {test}=require('node:test');const assert=require('node:assert/strict');
const {isSerialSimulator}=require('../src/config/serialSimulator');
test('only explicit unpackaged development launch enables simulator',()=>{
  const base={isPackaged:false,environment:'development',argv:['--serial-simulator']};
  assert.equal(isSerialSimulator(base),true);
  assert.equal(isSerialSimulator({...base,isPackaged:true}),false);
  assert.equal(isSerialSimulator({...base,environment:'production'}),false);
  assert.equal(isSerialSimulator({...base,argv:[]}),false);
});
test('normal port defaults remain unchanged',()=>assert.deepEqual(require('../src/serial/config').ports.map(p=>p.path),['COM1','COM2','COM3','COM4']));
test('preload without electron.app resolves isolated path safely',()=>{
  const vm=require('node:vm'),fs=require('node:fs');const module={exports:{}};
  const process={type:'renderer',env:{MODEL_ENV:'development'},argv:['--serial-simulator','--serial-simulator-data=C:/Test/isolated']};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/config/serialSimulator'),'utf8'),{module,process,require:()=>({})});
  assert.equal(module.exports.active(),true);assert.equal(module.exports.dataRoot(),'C:/Test/isolated');
  process.argv=[];assert.equal(module.exports.active(),false);
});
test('launcher isolates data and changes only in-memory test ports',()=>{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');const ports={ports:[{path:'COM1'},{path:'COM2'},{path:'COM3'},{path:'COM4'}]};const paths={};let mainLoaded=false;
  const app={isPackaged:false,setName:n=>assert.equal(n,'model-serial-simulator-test'),getPath:()=> 'C:/Test/AppData',setPath:(key,value)=>paths[key]=value};
  const proc={env:{},argv:[]};
  vm.runInNewContext(fs.readFileSync(require.resolve('./serial-simulator-entry.cjs'),'utf8'),{process:proc,require:name=>{
    if(name==='electron')return {app};if(name==='node:path')return path;if(name==='node:fs')return {mkdirSync(){}};
    if(name==='../src/serial/config')return ports;if(name==='../src/main'){mainLoaded=true;return {};}
    throw Error(name);
  }});
  assert.equal(proc.env.MODEL_ENV,'development');assert.equal(mainLoaded,true);assert.ok(paths.userData.endsWith('model-serial-simulator-test'));assert.ok(paths.sessionData.endsWith('session'));
  assert.deepEqual(ports.ports.map(p=>p.path),['COM21','COM2','COM23','COM24']);
});
