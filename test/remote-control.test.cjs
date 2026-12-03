const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const { createRemoteControl } = require('../src/services/remoteControl');
const { createCommandHandler } = require('../src/iot/commandHandler');
const { startDevelopmentIot } = require('../src/iot/runtime');
function fixture(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'model-remote-test-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    let calls = 0;
    const remote = createRemoteControl({ getWindow: () => ({ reload: () => calls++, isDestroyed: () => false }),
        getVersion: () => '2.2.4', getUptime: () => 10 });
    const options = { directory, deviceId: 'poc-' + 'a'.repeat(32), remote, now: () => 10000 };
    const input = { version: '1.0', requestId: randomUUID(), deviceId: options.deviceId,
        command: 'REFRESH_ORDER', issuedAt: 9000, expiresAt: 20000, payload: {} };
    return { options, input, remote, calls: () => calls, handler: createCommandHandler(options) };
}
test('HTTP and MQTT share refresh implementation; restart does not replay', t => {
    const f = fixture(t); f.remote.refresh(); assert.equal(f.calls(), 1);
    assert.equal(f.handler.handle(f.input).result.operation, 'RELOAD_REQUESTED');
    f.handler.handle(f.input); createCommandHandler(f.options).handle(f.input);
    assert.equal(f.calls(), 2);
});
test('status is real application status without refresh', t => {
    const f = fixture(t); const r = f.handler.handle({ ...f.input, command: 'GET_STATUS' });
    assert.equal(r.simulated, false); assert.equal(r.result.version, '2.2.4'); assert.equal(f.calls(), 0);
});
test('expired request never runs', t => {
    const f = fixture(t); assert.equal(f.handler.handle({ ...f.input, expiresAt: 9999 }).status, 'EXPIRED'); assert.equal(f.calls(), 0);
});
test('durable result remains pending across restart until PUBACK', t => {
    const f = fixture(t); const result = f.handler.handle(f.input);
    const restarted = createCommandHandler(f.options);
    assert.equal(restarted.pending().length, 1);
    restarted.acknowledge(result); assert.equal(restarted.pending().length, 0);
    restarted.handle(f.input); assert.equal(restarted.pending().length, 1);
    assert.equal(f.calls(), 1);
});
test('retained, hardware, wrong device, future and extra payload rejected', t => {
    const f = fixture(t);
    assert.throws(() => f.handler.handle(f.input, { retained: true }));
    for (const patch of [{ command: 'WASH' }, { deviceId: 'other' }, { issuedAt: 16000 }, { payload: { url: 'http://localhost' } }])
        assert.throws(() => f.handler.handle({ ...f.input, ...patch }));
    assert.equal(f.calls(), 0);
});
test('request conflict and missing window do not masquerade as success', t => {
    const f = fixture(t); f.handler.handle(f.input);
    assert.throws(() => f.handler.handle({ ...f.input, command: 'GET_STATUS' }));
    const remote = createRemoteControl({ getWindow: () => null, getVersion: () => 'x' });
    assert.throws(() => remote.refresh());
});
test('production never starts MQTT even when flag supplied', () => {
    let called = false;
    const r = startDevelopmentIot({ environment: 'production', enabled: true, connect: () => { called = true; } });
    assert.equal(r.status().status, 'DISABLED'); assert.equal(called, false); r.stop();
});
test('old status probes are bounded without pruning physical dedup or pending refresh results',t=>{
    const f=fixture(t);let clock=10000;
    const handler=createCommandHandler({...f.options,now:()=>clock});
    handler.handle(f.input);
    const status={...f.input,requestId:randomUUID(),command:'GET_STATUS'};
    handler.handle(status);
    clock=1000000;
    handler.handle({...status,requestId:randomUUID(),issuedAt:clock,expiresAt:clock+10000});
    const records=JSON.parse(fs.readFileSync(path.join(f.options.directory,'remote-journal.json'),'utf8'));
    assert.ok(records[f.input.requestId]);assert.equal(records[status.requestId],undefined);
    assert.equal(handler.handle(f.input).status,'SUCCESS');assert.equal(f.calls(),1);
});
