const fs = require('fs');
const path = require('path');
const { X509Certificate, createPrivateKey, createHash } = require('crypto');
const { createCommandHandler } = require('./commandHandler');
const { createProgressOutbox } = require('./progressOutbox');

function startDevelopmentIot({ environment, enabled, directory, getUser, remote, logger, onVerified=()=>{},
    timers={setTimeout,clearTimeout,setInterval,clearInterval},
    connect = (...args) => require('mqtt').connect(...args) }) {
    const {setTimeout,clearTimeout,setInterval,clearInterval}=timers;
    let client = null, stopped = false, timer = null, verificationTimer = null, attempt = 0;
    let flushCurrent=async()=>{};
    const state = { status: 'DISABLED', connected: false };
    const handlers=new Map();
    const progressBoxes=new Map();
    const progressTimer=environment==='development' && enabled===true ? setInterval(()=>{void flushCurrent().catch(()=>{});},2000):null;
    progressTimer?.unref?.();
    const diagnostics = environment === 'development' && enabled === true ? setInterval(() => {
        try { logger.warn(`[IOT] Connection snapshot; status=${state.status}; device=${state.deviceId || 'pending'}; connectedAt=${state.connectedAt || '-'}; disconnectCount=${state.disconnectCount || 0}`); } catch {}
    }, 300000) : null;
    diagnostics?.unref?.();
    const set = (status, connected = false) => {
        if(state.status!==status){
            try{logger.warn(`[IOT] ${state.status} -> ${status}; device=${state.deviceId || 'pending'}; retry=${attempt}`);}catch{}
            state.lastTransitionAt=new Date().toISOString();
            if(status==='CONNECTED')state.connectedAt=state.lastTransitionAt;
            if(state.connected && !connected){state.disconnectedAt=state.lastTransitionAt;state.disconnectCount=(state.disconnectCount || 0)+1;}
        }
        Object.assign(state,{status,connected});
    };
    async function open() {
        if (stopped) return;
        try {
            const user = await getUser();
            const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'registration.json'), 'utf8'));
            const entry = manifest.candidate || manifest.active;
            if (!user?.userId || entry?.userId !== user.userId || manifest.selectedUserId !== user.userId
                || !/^[a-f0-9-]{36}$/.test(entry.registrationId || '') || !/^poc-[a-f0-9]{32}$/.test(entry.deviceId || '')
                || !entry.certificateArn?.startsWith('arn:aws:iot:ap-northeast-2:103930328445:cert/')
                || entry.endpoint !== 'aj55a1elxbw5p-ats.iot.ap-northeast-2.amazonaws.com') throw Error('REGISTRATION_REQUIRED');
            const base = path.join(directory, 'credentials', entry.registrationId);
            const cert = fs.readFileSync(path.join(base, 'device.crt.pem'));
            const key = fs.readFileSync(path.join(base, 'private.key.pem'));
            const x509 = new X509Certificate(cert);
            if (!x509.checkPrivateKey(createPrivateKey(key)) || Date.parse(x509.validTo) <= Date.now()
                || Date.parse(x509.validFrom) > Date.now()
                || !entry.certificateArn.endsWith('/' + createHash('sha256').update(x509.raw).digest('hex'))) throw Error('INVALID_CREDENTIALS');
            if(!progressBoxes.has(entry.deviceId))progressBoxes.set(entry.deviceId,createProgressOutbox({directory:path.join(directory,'commands',entry.deviceId),deviceId:entry.deviceId,userId:entry.userId}));
            const progressBox=progressBoxes.get(entry.deviceId);
            if(!handlers.has(entry.deviceId))handlers.set(entry.deviceId,createCommandHandler({ directory: path.join(directory, 'commands', entry.deviceId), deviceId: entry.deviceId,userId:entry.userId, remote,logger,
                onProgress:(command,event,sequence)=>progressBox.add(command,event,sequence) }));
            const handler=handlers.get(entry.deviceId);
            Object.assign(state,{registrationId:entry.registrationId,userId:entry.userId,deviceId:entry.deviceId});
            const topic = `model/dev/devices/${entry.deviceId}`;
            set('CONNECTING');
            const c = connect(`mqtts://${entry.endpoint}:8883`, { clientId: entry.deviceId, cert, key,
                protocolVersion: 5, clean: true, rejectUnauthorized: true, minVersion: 'TLSv1.2',
                keepalive:60,reconnectPeriod: 0, connectTimeout: 15000, queueQoSZero: false, resubscribe: false,
                properties: { sessionExpiryInterval: 0, maximumPacketSize: 16384 } });
            client = c;
            const current = () => !stopped && client === c;
            // Detach first: even a socket that never emits close must not stop retries.
            // Handlers/outboxes survive replacement, including physical work in flight.
            function retire(reason){
                if(!current())return;
                set(reason);client=null;clearTimeout(verificationTimer);verificationTimer=null;
                state.recoveryCount=(state.recoveryCount || 0)+1;
                try{c.end(true);}catch{}
                try{c.stream?.destroy();}catch{}
                retry();
            }
            verificationTimer = setTimeout(() => retire('VERIFICATION_TIMEOUT'), 30000);
            verificationTimer.unref?.();
            function send(topic,body){
                return new Promise((resolve,reject)=>{
                    const timeout=setTimeout(()=>reject(Error('RESULT_PUBLISH_TIMEOUT')),10000);
                    try{c.publish(topic,JSON.stringify(body),{qos:1,retain:false},error=>{
                        clearTimeout(timeout);error?reject(error):resolve();
                    });}catch(error){clearTimeout(timeout);reject(error);}
                });
            }
            let flushing = false;
            async function flush() {
                if (flushing || !current() || !state.connected) return;
                flushing = true;
                try {
                    if ((await getUser())?.userId !== entry.userId) { retire('ACCOUNT_CHANGED'); return; }
                    for (const result of handler.pending()) {
                        if (!current() || !state.connected) return;
                        await send(`${topic}/response`,result);
                        if(!current())return;
                        handler.acknowledge(result);
                    }
                    // Progress errors are isolated from command results and the live socket.
                    for(const event of progressBox.pending()){
                        if(!current() || !state.connected)return;
                        try{
                            await new Promise((resolve,reject)=>{
                                const timeout=setTimeout(()=>reject(Error('PROGRESS_PUBLISH_TIMEOUT')),3000);
                                c.publish(`${topic}/response`,JSON.stringify(event),{qos:1,retain:false},error=>{clearTimeout(timeout);error?reject(error):resolve();});
                            });
                            progressBox.markSent(event);
                        }catch{break;}
                    }
                } catch {
                    logger.warn('[IOT] Result pending; reconnect will retry result only.');
                    retire('RESULT_PUBLISH_FAILED');
                }
                finally { flushing = false; }
            }
            flushCurrent=flush;
            c.on('connect', () => {
                if (!current()) return;
                c.subscribe(`${topic}/command`, { qos: 1 }, (error, grants) => {
                    if (!current()) return;
                    if (error || !grants?.length || grants.some(g => g.qos > 1)) { retire('SUBSCRIPTION_FAILED'); return; }
                    c.publish(`${topic}/status`, JSON.stringify({ deviceId: entry.deviceId, userId: user.userId,
                        status: 'ONLINE', simulated: false, timestamp: Date.now() }), { qos: 1, retain: false }, error => {
                        if (!current()) return;
                        if (error) { retire('STATUS_PUBLISH_FAILED'); return; }
                        clearTimeout(verificationTimer); verificationTimer = null;
                        attempt = 0; set('CONNECTED', true);
                        Promise.resolve().then(()=>onVerified(entry)).catch(()=>logger.warn('[IOT] Activation pending.'));
                        void flush();
                    });
                });
            });
            c.on('message', (receivedTopic, buffer, packet) => {
                if (!current() || !state.connected || receivedTopic !== `${topic}/command` || buffer.length > 16384) return;
                void (async () => {
                    if ((await getUser())?.userId !== entry.userId) { retire('ACCOUNT_CHANGED'); return; }
                    const command=JSON.parse(buffer.toString('utf8'));
                    if(command.eventType==='PROGRESS_ACK'){
                        if(!packet.retain && command.deviceId===entry.deviceId && command.userId===entry.userId)progressBox.acknowledge(command);
                        return;
                    }
                    if(/^[a-f0-9-]{36}$/.test(command.requestId || '') && ['GET_STATUS','REFRESH_ORDER','ADMIN_ORDER','TEST_DRINK','CUP_ORDER','ICE_ORDER',...require('./managementPayload').managementCommands].includes(command.command)){
                        try{logger.warn(`[IOT] Command received; requestId=${command.requestId}; command=${command.command}`);}catch{}
                    }
                    const result=await handler.handleAsync(command, { retained: packet.retain });
                    if(result){try{logger.warn(`[IOT] Command result; requestId=${result.requestId}; command=${result.command}; status=${result.status}`);}catch{}}
                    // Work can finish after a new connection has replaced this socket.
                    await flushCurrent();
                })().catch(() => logger.warn('[IOT] Command rejected or result uncertain.'));
            });
            c.on('error', () => retire('CONNECTION_ERROR'));
            c.on('close', () => { if (current()) { clearTimeout(verificationTimer); verificationTimer = null; client = null; retry(); } });
        } catch { set('REGISTRATION_OR_CONNECTION_REQUIRED'); retry(); }
    }
    function retry() {
        if (stopped || timer) return;
        set('RETRY_WAIT');
        timer = setTimeout(() => { timer = null; void open(); }, Math.min(60000, 1000 * 2 ** Math.min(attempt++, 6)) + Math.random() * 1000);
        timer.unref?.();
    }
    if (environment === 'development' && enabled === true) void open();
    return { status: () => ({ ...state }), stop() { stopped = true; clearInterval(progressTimer);clearInterval(diagnostics); clearTimeout(timer); clearTimeout(verificationTimer); client?.end(true); set('STOPPED'); } };
}
module.exports = { startDevelopmentIot };
