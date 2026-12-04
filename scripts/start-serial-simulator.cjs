const fs=require('node:fs');const path=require('node:path');const net=require('node:net');const {spawn}=require('node:child_process');
async function preflight(){
  const response=await fetch('http://127.0.0.1:5188/api/state',{signal:AbortSignal.timeout(2000)});
  if(!response.ok)throw Error('시뮬레이터 서버를 먼저 실행하세요.');
  const {connections}=await response.json();
  for(const [board,port] of [['main','COM11'],['ice','COM13'],['cup','COM14']])
    if(!connections?.some(c=>c.board===board&&c.path===port&&c.open))throw Error(`${board} ${port} 시뮬레이터 연결이 필요합니다.`);
  const ports=await require('serialport').SerialPort.list();
  for(const port of ['COM21','COM23','COM24']) if(!ports.some(p=>p.path===port&&/HHD/i.test(p.manufacturer||'')))throw Error(`${port}: 검증된 가상 포트가 아닙니다.`);
  await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',()=>reject(Error('3142 포트 사용 중입니다. 다른 머신/IoT 테스트 앱을 종료해 주세요.')));s.listen(3142,'0.0.0.0',()=>s.close(resolve));});
  const root=path.join(process.env.APPDATA,'model-serial-simulator-test');fs.mkdirSync(root,{recursive:true});
  const fd=fs.openSync(path.join(root,'launcher.log'),'a');
  const env={...process.env,MODEL_ENV:'development',NODE_ENV:'development'};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(require('electron'),[path.join(__dirname,'serial-simulator-entry.cjs'),'--serial-simulator'],{cwd:path.resolve(__dirname,'..'),env,detached:true,stdio:['ignore',fd,fd],windowsHide:false});
  child.once('error',e=>{console.error(e.message);process.exitCode=1;});
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  child.unref();fs.closeSync(fd);console.log(`창모드 테스트 머신 실행: PID ${child.pid}\n독립 데이터: ${root}`);
}
preflight().catch(e=>{console.error(e.message);process.exitCode=1;});
