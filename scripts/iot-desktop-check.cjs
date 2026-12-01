// Isolated Electron check: no machine main.js, serial ports, payment or sales imports.
const {app,BrowserWindow}=require('electron');
const fs=require('fs');const path=require('path');const http=require('http');const {spawn}=require('child_process');
const {initializeMachineIot}=require('../src/iot/controller');
const {createRemoteControl}=require('../src/services/remoteControl');
const {createDevelopmentLogin}=require('../src/iot/developmentLogin');
const root=path.join(app.getPath('appData'),'model-iot-machine-dev-check');
app.setPath('userData',root);
const userId='model0002';const BASE='https://w3e145ynx4.execute-api.ap-northeast-2.amazonaws.com';
let controller,window,tunnel,server,loads=0;
const noTunnel=process.argv.includes('--iot-no-tunnel');
// Packaged GUI applications may outlive their launching terminal/stdout pipe.
// Diagnostics must not write to that pipe or interrupt the Electron event loop.
function diagnostic(message){
 try{fs.mkdirSync(root,{recursive:true});fs.appendFileSync(path.join(root,'desktop-check.log'),`${new Date().toISOString()} ${message}\n`);}catch{}
}
const logger={warn:message=>diagnostic(message)};
app.whenReady().then(async()=>{
 fs.mkdirSync(root,{recursive:true});
 const config=path.join(root,'config.json');
 if(!fs.existsSync(config))fs.writeFileSync(config,JSON.stringify({user:{userId}}),{flag:'wx',mode:0o600});
 const getUser=async()=>JSON.parse(fs.readFileSync(config,'utf8')).user;
 const login=createDevelopmentLogin({saveUser:async user=>{
  const previous=JSON.parse(fs.readFileSync(config,'utf8'));
  const temporary=config+'.tmp';
  fs.writeFileSync(temporary,JSON.stringify({...previous,user},null,2),{mode:0o600});fs.renameSync(temporary,config);
 },onAuthenticated:()=>{tunnel?.kill();tunnel=null;controller?.accountChanged();}});
 server=http.createServer(async(req,res)=>{
  const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  try{
   if(req.url==='/health'){send(200,{status:'ok',isolatedTest:true});return;}
   if(req.url==='/iot/enrollment-challenge' && req.method==='POST'){
    let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('Too large');}
    if(!controller)throw Error('Not ready');send(200,await controller.challenge(JSON.parse(body)));return;
   }
   if(!['127.0.0.1:3142','localhost:3142'].includes(req.headers.host)){send(403,{error:'LOCAL_ONLY'});return;}
   if(req.url==='/test-login' && req.method==='POST'){
    if(req.headers.origin!==`http://${req.headers.host}` || !/^application\/json\b/i.test(req.headers['content-type'] || '')){send(403,{success:false,message:'로컬 로그인 화면에서 요청해 주세요.'});return;}
    if(!controller){send(503,{success:false,message:'시작 중입니다. 잠시 후 다시 시도해 주세요.'});return;}
    let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('Too large');}
    const result=await login(JSON.parse(body));send(result.status,result.body);return;
   }
   if(req.url==='/test-status'){send(200,{userId:(await getUser())?.userId,loads,isolatedTest:true,tunnelStarted:Boolean(tunnel),...controller?.status()});return;}
   if(req.url!=='/'){send(404,{error:'NOT_FOUND'});return;}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'});
   res.end(fs.readFileSync(path.join(__dirname,'iot-desktop-check.html')));
  }catch{send(403,{accepted:false});}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(3142,'127.0.0.1',resolve);});
 window=new BrowserWindow({width:1000,height:800,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
 window.webContents.on('did-finish-load',()=>{loads++;diagnostic(`Isolated Electron page loaded: ${loads}`);});
 await window.loadURL('http://127.0.0.1:3142/');
 if(!noTunnel){
 const response=await fetch(`${BASE}/model_machine_registry?func=get-tunnel-token&userId=${encodeURIComponent((await getUser()).userId)}`,{signal:AbortSignal.timeout(25000)});
 const data=await response.json();if(!response.ok || !data.data?.token)throw Error('Development tunnel token unavailable');
 tunnel=spawn(path.resolve(__dirname,'../resources/cloudflared.exe'),['tunnel','run','--token',data.data.token],{windowsHide:true,stdio:'ignore'});
 tunnel.on('error',()=>diagnostic('Test connector failed to start'));
 }
 const remote=createRemoteControl({getWindow:()=>window,getVersion:()=>require('../package.json').version});
 controller=initializeMachineIot({environment:'development',enabled:true,directory:path.join(root,'iot'),getUser,remote,logger});
 diagnostic('Isolated desktop test ready: model0002; no serial/payment modules loaded.');
}).catch(()=>{diagnostic('Isolated check failed before startup completed.');app.quit();});
app.on('before-quit',()=>{controller?.stop();tunnel?.kill();server?.close();});
app.on('window-all-closed',()=>app.quit());
