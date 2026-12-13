import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createECDH, randomBytes } from 'node:crypto';
import { Guard } from '../src/guard.js';
import { Simulator } from '../src/simulator.js';
import { config, subscribe, deliver, owned, sender, pushStatus } from '../src/channels.js';
import { createApp } from '../src/server.js';

function lab(t) {
  let n = Date.now();
  const g = new Guard({ now: () => n }),
    s = new Simulator(g);
  t.after(() => g.db.close());
  const advance = (ms) => {
    n += ms;
    g.tick();
    s.tick();
  };
  const command = (type = 'BUZZER_TEST', requestId = randomUUID()) =>
    g.submit({ type, requestId }, 'operator');
  return { s, g, advance, command };
}
test('T02 kualitas independen, celah dan penolakan paket cacat', (t) => {
  const { s, g, command } = lab(t);
  for (const mode of ['warm-up', 'fault', 'clock']) {
    s.scenario(mode);
    assert.throws(() => command());
  }
  const raw = s.state();
  raw.gas.rawAdc = 4096;
  assert.throws(() => g.ingest(raw));
  s.scenario('warm-fire');
  assert.deepEqual(g.active.causes, ['flame']);
  assert.equal(g.last.gas.detected, null);
  assert.ok(g.samples('1m').some((x) => x.gap && x.value === null));
});
test('T03/T09 eskalasi satu insiden, ACK idempoten saat offline, pulih hanya secara lokal', (t) => {
  const { s, g, command } = lab(t);
  s.scenario('gas');
  const id = g.active.incidentId;
  s.scenario('keduanya');
  s.sample();
  assert.equal(g.active.incidentId, id);
  s.scenario('offline');
  g.ack(id, 'operator');
  g.ack(id, 'operator');
  assert.equal(g.events({ kind: 'Alarm' }).items.filter((x) => x.type === 'ACK').length, 1);
  assert.equal(g.last.outputs.buzzer, 'alarm');
  assert.throws(() => command());
  s.scenario('reconnect');
  s.scenario('normal');
  assert.ok(g.active);
  s.scenario('local-check');
  assert.ok(g.incident(id).recoveredAt);
  assert.throws(() => command());
  s.scenario('arm');
  command();
});
test('T04 stale 6s, offline 15s, last will dan seq lama tidak mengambil alih', (t) => {
  const { s, g, advance, command } = lab(t);
  const p = s.state();
  assert.equal(g.ingest(p), false);
  s.scenario('stale');
  advance(5999);
  assert.equal(g.snapshot().stale, false);
  advance(1);
  assert.ok(g.snapshot().stale);
  assert.throws(() => command());
  advance(9000);
  assert.equal(g.snapshot().online, false);
  s.scenario('normal');
  s.scenario('reconnect');
  assert.equal(g.presence({ ...p, status: 'offline' }), false);
  assert.equal(g.presence({ ...p, status: 'online' }), false);
  assert.ok(g.online);
  assert.equal(g.ingest({ ...p, seq: 100 }), false);
});
test('T05 reboot mempertahankan penguncian dan mencabut arm', (t) => {
  const { s, g } = lab(t);
  s.scenario('api');
  const id = g.active.incidentId,
    boot = s.bootId;
  s.scenario('reboot');
  assert.notEqual(s.bootId, boot);
  assert.equal(g.active.incidentId, id);
  assert.equal(s.armed, false);
  assert.equal(g.last.outputs.relayEnergized, false);
});
test('T06 batas waktu uji, interlock, STOP tidak mematikan alarm', (t) => {
  const { s, g, advance, command } = lab(t);
  for (const [type, ms] of [
    ['BUZZER_TEST', 2000],
    ['RELAY_TEST', 1000],
  ]) {
    command(type);
    advance(350);
    assert.equal(s.test, type);
    advance(ms - 1);
    assert.equal(s.test, type);
    advance(1);
    assert.equal(s.test, null);
  }
  command('OUTPUT_STOP');
  advance(350);
  assert.throws(() => command());
  s.scenario('arm');
  command('RELAY_TEST');
  advance(350);
  s.scenario('gas');
  assert.equal(s.test, null);
  command('OUTPUT_STOP');
  advance(350);
  assert.equal(g.last.outputs.buzzer, 'alarm');
});
test('T07 duplikat, tab lain, sesi salah, expiry dan penolakan', (t) => {
  const { s, g, advance, command } = lab(t);
  const c = command();
  assert.equal(command(c.type, c.requestId).commandId, c.commandId);
  assert.throws(() => command('RELAY_TEST', c.requestId));
  assert.throws(() => command());
  const w = s.work[0].wire;
  advance(350);
  const until = s.until;
  advance(500);
  assert.equal(s.execute(w).status, 'APPLIED');
  assert.equal(s.until, until);
  assert.equal(s.execute({ ...w, commandId: 'wrong', targetBootId: 'other' }).reason, 'SESSION');
  advance(4150);
  assert.equal(s.execute({ ...w, commandId: 'expired' }).reason, 'EXPIRED');
  s.scenario('reject');
  command();
  advance(350);
  assert.equal(g.latest.status, 'REJECTED');
});
test('T07 putus saat dispatch, timeout 7s, rekonsiliasi dan hasil terlambat', (t) => {
  const { s, g, advance, command } = lab(t);
  command();
  s.scenario('offline');
  s.scenario('reconnect');
  advance(350);
  assert.equal(s.test, null);
  advance(6650);
  assert.equal(g.latest.status, 'TIMED_OUT');
  s.scenario('arm');
  s.scenario('late');
  const c = command();
  advance(350);
  advance(5650);
  advance(1000);
  assert.equal(g.latest.status, 'TIMED_OUT');
  assert.throws(() => command());
  advance(1350);
  assert.equal(g.latest.status, 'APPLIED');
  assert.ok(g.latest.late && g.latest.timedOutAt);
  assert.equal(g.all('SELECT * FROM events WHERE ref=?', c.commandId).length, 3);
});
test('T07 restart SQLite tidak mengirim ulang kontrol dan mempertahankan riwayat', () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-')),
    file = join(dir, 'test.sqlite');
  let g = new Guard({ file });
  const s = new Simulator(g);
  const c = g.submit({ type: 'RELAY_TEST', requestId: 'abc' }, 'operator');
  s.scenario('gas');
  const i = g.active.incidentId;
  g.db.close();
  g = new Guard({ file });
  assert.equal(g.command(c.commandId).status, 'TIMED_OUT');
  assert.equal(g.active.incidentId, i);
  assert.equal(g.online, false);
  g.db.close();
  rmSync(dir, { recursive: true });
});
test('T10 transaksi antrean, deduplikasi, TTL, retry dan pencabutan', async (t) => {
  const { s, g, advance } = lab(t);
  g.run("INSERT INTO accounts VALUES('operator','operator','test-only')");
  const payload = {
    endpoint: 'https://fcm.googleapis.com/demo',
    keys: {
      auth: Buffer.alloc(16).toString('base64url'),
      p256dh: Buffer.alloc(65).toString('base64url'),
    },
  };
  const { id } = subscribe(g, 'operator', payload);
  assert.throws(() => owned(g, 'pemantau', id));
  assert.throws(() => subscribe(g, 'operator', { ...payload, endpoint: 'https://localhost/' }));
  s.scenario('gas');
  s.sample();
  s.scenario('reconnect');
  s.scenario('keduanya');
  assert.equal(g.all('SELECT * FROM queue').length, 2);
  await deliver(g, async () => {
    throw { statusCode: 503 };
  });
  advance(5001);
  const sent = [];
  await deliver(g, async (_, p) => sent.push(p));
  assert.equal(sent.length, 2);
  assert.ok(sent[0].title.startsWith('[UJI]'));
  g.enqueue(id, {});
  advance(121000);
  await deliver(g, async () => assert.fail());
  assert.equal(g.one("SELECT COUNT(*) n FROM queue WHERE status='EXPIRED'").n, 1);
  g.enqueue(id, {});
  await deliver(g, async () => {
    throw { statusCode: 410 };
  });
  assert.throws(() => owned(g, 'operator', id));
  assert.equal(config({ LIVE_TELEGRAM_TOKEN: 'dummy' }, true).token, undefined);
});
test('T07 receipt event duplikat dan historis tidak mengganti keadaan baru', (t) => {
  const { s, g } = lab(t);
  s.scenario('gas');
  const p = s.state();
  s.scenario('reboot');
  const e = { ...p, eventId: 'evt-7', type: 'ALARM_STARTED', replay: true };
  const seq = g.last.bootId;
  assert.deepEqual(g.receiveEvent(e), g.receiveEvent(e));
  assert.equal(g.one('SELECT COUNT(*) n FROM receipts WHERE id=?', e.eventId).n, 1);
  assert.throws(() => g.receiveEvent({ ...e, seq: 9999 }));
  assert.equal(g.events({ kind: 'Alarm' }).items.length, 1);
  assert.equal(g.last.bootId, seq);
});

test('T10 enkripsi VAPID tanpa kirim, push dan tautan lewat pekerja tiruan', async (t) => {
  try { import.meta.resolve('web-push'); }
  catch { return t.skip('Pasang paket dengan npm ci untuk menguji Web Push'); }
  const { default: push } = await import('web-push');
  const pair = createECDH('prime256v1');
  const sub = {
    endpoint: 'https://fcm.googleapis.com/test-only',
    keys: {p256dh: pair.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url')},
  };
  const {g,s} = lab(t);
  g.run("INSERT INTO accounts VALUES('operator','operator','test-only')");
  subscribe(g, 'operator', sub);
  s.scenario('gas');
  const data = g.one('SELECT data FROM queue').data;
  const payload = JSON.parse(data);
  const details = push.generateRequestDetails(sub, data, {
    vapidDetails: { subject: 'mailto:demo@example.invalid', ...push.generateVAPIDKeys() },
    TTL:120, urgency:'high',
  });
  assert.equal(details.headers['Content-Encoding'], 'aes128gcm');
  assert.ok(details.headers.Authorization.startsWith('vapid '));
  assert.ok(!details.body.includes(Buffer.from(payload.title)));
  const handlers = {}, opened = [], shown = [];
  const origin = 'https://guard.example.invalid';
  const self = {
    addEventListener: (key,callback) => {handlers[key]=callback;},
    registration: {showNotification: async (title,options) => shown.push({title,...options})},
  };
  const clients = { matchAll: async()=>[], openWindow: async url=>opened.push(url) };
  runInNewContext(readFileSync(new URL('../../dashboard/web/sw.js',import.meta.url),'utf8'),
    {self,clients,location:{origin},URL});
  let pending;
  const waitUntil = promise => {pending = promise;};
  handlers.push({data:{json:()=>payload},waitUntil});
  await pending;
  assert.match(shown[0].title,/^\[UJI\]/);
  assert.equal(shown[0].tag,g.active.incidentId);
  handlers.notificationclick({notification:{...shown[0],close(){}},waitUntil});
  await pending;
  handlers.notificationclick({notification:{data:{url:'https://outside.invalid/'},close(){}},waitUntil});
  await pending;
  assert.deepEqual(opened,[origin+'/riwayat/'+g.active.incidentId]);
});
for (const demo of [true, false]) {
test('T08 ' + (demo ? 'HTTP bawaan' : 'Fastify') + ', SSE, CSRF, role, logout dan reconnect', async (t) => {
  if (!demo) {
    try { import.meta.resolve('fastify'); }
    catch { return t.skip('Pasang paket dengan npm ci untuk menguji Fastify'); }
  }
  const port = 24000 + Math.floor(Math.random() * 12000),
    origin = 'http://127.0.0.1:' + port;
  const app = await createApp({ env: { ORIGIN: origin }, demo });
  await app.listen();
  t.after(() => app.close());
  async function client(name, password) {
    let csrf = '',
      cookie = '';
    async function req(path, body, method = body ? 'POST' : 'GET', extra = {}) {
      const r = await fetch(origin + '/api/v1' + path, {
        method,
        headers: { cookie, origin, 'content-type': 'application/json', 'x-csrf-token': csrf, ...extra },
        body: JSON.stringify(body),
      });
      if (r.headers.has('set-cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0];
      return r;
    }
    csrf = (await (await req('/session')).json()).csrf;
    const login = await req('/session', { name, password });
    assert.equal(login.status, 200);
    csrf = (await login.json()).csrf;
    return req;
  }
  const view = await client('pemantau', 'pemantau-demo'),
    op = await client('operator', 'operator-demo');
  const cmd = '/devices/sim-01/commands',
    body = { requestId: 'r1', type: 'BUZZER_TEST' };
  assert.equal((await view(cmd, body)).status, 403);
  assert.equal((await op(cmd, body, 'POST', { 'x-csrf-token': 'x' })).status, 403);
  assert.equal((await op(cmd, body, 'POST', { origin: 'https://other.invalid' })).status, 403);
  assert.equal(app.g.latest, null);
  const stream = '/devices/sim-01/stream';
  const reader = (await view(stream)).body.getReader();
  const read = async (r) => new TextDecoder().decode((await r.read()).value);
  assert.match(await read(reader), /event: snapshot/);
  assert.equal((await op(cmd, body)).status, 202);
  assert.match(await read(reader), /command.updated/);
  await op('/sim/scenario', { scenario: 'gas' });
  const fresh = (await view(stream)).body.getReader();
  assert.match(await read(fresh), /ALARM_STARTED/);
  await view('/session', {}, 'DELETE');
  assert.ok((await fresh.read()).done);
  assert.equal((await view(stream)).status, 401);
  assert.equal((await op('/devices/sim-01/samples?range=30m')).status, 400);
  assert.equal((await op('/devices/sim-01/events?day=2026-02-31')).status, 400);
  assert.equal((await op('/devices/esp32-01/snapshot')).status, 404);
});
}
test('T03 QoS 1 memulihkan insiden ketika telemetri QoS 0 hilang', (t) => {
  const { s, g } = lab(t);
  s.mode = 'gas';
  s.seq += 1;
  const p = s.state(),
    e = { ...p, eventId: 'critical', type: 'ALARM_STARTED', snapshot: p, replay: false };
  assert.equal(g.receiveEvent(e).eventId, 'critical');
  assert.equal(g.active.incidentId, p.alarm.incidentId);
  assert.equal(g.ingest(p), false);
  assert.equal(g.events({ kind: 'Alarm' }).items.length, 1);
  assert.equal(g.receiveEvent(e).eventId, 'critical');
});
test('T07 histori baru dari sesi lama tidak memicu alarm aktif', (t) => {
  const { s, g } = lab(t);
  s.mode = 'api';
  s.seq += 1;
  const p = s.state();
  const e = { ...p, eventId: 'evt-old', type: 'ALARM_STARTED', replay: true };
  g.receiveEvent(e);
  assert.ok(g.incident(p.alarm.incidentId).historical);
  assert.equal(g.active, null);
  assert.equal(g.all('SELECT * FROM queue').length, 0);
});
test('T08 live menolak HTTP biasa dan mode simulasi tidak memuat rahasia live', async () => {
  await assert.rejects(createApp({ env: { MODE: 'live', ORIGIN: 'http://127.0.0.1:8881' } }));
  await assert.rejects(
    createApp({ demo: true, env: { MODE: 'live', ORIGIN: 'https://localhost:8443' } }),
  );
  await assert.rejects(createApp({ env: { MODE: 'sim', BIND: '0.0.0.0' } }));
});
test('T12 20 perintah dengan jam virtual, tidak ada klaim katup', (t) => {
  const { g, advance, command } = lab(t);
  for (let n = 0; n < 20; n++) {
    command();
    advance(350);
    assert.equal(g.latest.status, 'APPLIED');
    assert.equal(g.last.outputs.valvePosition, 'unknown');
    advance(2000);
  }
});

test('T02 grafik api independen saat gas belum siap dan saat tautan berganti', (t) => {
  const {s,g,advance} = lab(t);
  s.scenario('warm-fire');
  const p = g.samples('1m').at(-1);
  assert.equal(p.value, null);
  assert.equal(p.detected,null);
  assert.equal(p.flameGap, false);
  assert.equal(p.flame,870);
  assert.equal(p.flameDetected,true);
  assert.equal(p.flameThreshold,1500);
  s.scenario('normal');
  advance(3000);
  s.scenario('reconnect');
  const latest = g.samples('5m').at(-1);
  assert.equal(latest.flameGap,true);
  assert.equal(latest.gap,true);
  assert.equal(latest.baseline,1200);
  assert.equal(latest.flameDetected,false);
});

test('T10 email, Telegram, deduplikasi, pengiriman uji dan waktu kegagalan sementara', async t=>{
  const {s,g,advance} = lab(t);
  g.email = g.telegram = true;
  const c = {origin:'https://guard.example.invalid',emailKey:'dummy',emailFrom:'test@example.invalid',
    emailTo:'member@example.invalid',token:'dummy',chat:'dummy'};
  assert.equal(config({LIVE_EMAIL_TO:c.emailTo},true).emailTo, undefined);
  const deliveries = [];
  const transport = await sender(g, c, async (url, options)=>{
    deliveries.push([url,options]);
    if (url.includes('resend') && deliveries.filter(([u])=>u===url).length===1)
      return new Response('{}',{status:429});
    return Response.json({id:'mock-id',ok:true});
  });
  s.scenario('gas');
  s.sample();
  s.scenario('keduanya');
  assert.equal(g.all('SELECT id FROM queue').length,4);
  await deliver(g,transport);
  advance(6000);
  await deliver(g,transport);
  assert.equal(deliveries.length,5);
  const mail = deliveries.filter(([u])=>u==='https://api.resend.com/emails').map(([,p])=>p);
  assert.equal(mail.length,3);
  assert.equal(mail[0].headers['idempotency-key'],mail[2].headers['idempotency-key']);
  assert.notEqual(mail[0].headers['idempotency-key'],mail[1].headers['idempotency-key']);
  for(const m of mail) {
    const body=JSON.parse(m.body);
    assert.deepEqual(body.to,[c.emailTo]);
    assert.match(body.subject,/^\[UJI\]/);
    assert.match(body.text,/Gas 1690 ADC.*Api/);
    assert.ok(body.text.includes('/riwayat/'+g.active.incidentId));
  }
  const status=pushStatus(g,'operator',c);
  assert.equal(status.emailLast.status,'ACCEPTED');
  assert.equal(status.telegramLast.status,'ACCEPTED');
  assert.ok(!JSON.stringify(status).includes(c.emailTo));
});
test('T08 Render mewajibkan mode, host HTTPS dan cookie Secure di belakang proksi',async t=>{
  const env = { RENDER:'true',MODE:'sim',ORIGIN:'https://guard.example.invalid',
    PORT:String(38000+Math.floor(Math.random()*1000)),
    SIM_OPERATOR_PASSWORD:randomUUID(), SIM_VIEWER_PASSWORD:randomUUID() };
  await assert.rejects(createApp({env:{...env,MODE:undefined}}));
  await assert.rejects(createApp({env:{...env,ORIGIN:'http://127.0.0.1'}}));
  const app=await createApp({env});
  t.after(()=>app.close());
  await app.listen();
  const http = await import('node:http');
  const request = (path,proto) => new Promise((resolve,reject)=>{
    http.get({host:'127.0.0.1',port:env.PORT,path,headers:{Host:'guard.example.invalid','X-Forwarded-Proto':proto}},
      res=>{res.resume();resolve(res)}).on('error',reject);
  });
  assert.equal((await request('/healthz','http')).statusCode,200);
  assert.equal((await request('/api/v1/session','http')).statusCode,403);
  const session=await request('/api/v1/session','https');
  assert.equal(session.statusCode,200);
  assert.match(session.headers['set-cookie'][0],/Secure/);
});

test('T11 USB tiruan menolak mode simulasi, akun pemantau dan identitas alat berbeda sebelum sandi', async ()=>{
  const script=readFileSync(new URL('../../dashboard/web/bridge.js',import.meta.url),'utf8');
  const nonce='1'.repeat(32);
  for (const [role,source,device,expected] of [
    ['operator','Simulasi','esp32-01',0],['pemantau','ESP32','esp32-01',0],
    ['operator','ESP32','other',1],['operator','ESP32','esp32-01',2]
  ]) {
    let opened=false,closed=false;
    const sent=[],lines=['boot\nLPG1 RE','ADY '+device+' '+nonce+'\r\n','LPG1 SAVED '+nonce+'\n'];
    const port={
      open:async ({baudRate})=>{assert.equal(baudRate,115200);opened=true},
      close:async()=>{closed=true},
      readable:{getReader:()=>({read:async()=>({value:Buffer.from(lines.shift())}),releaseLock(){}})},
      writable:{getWriter:()=>({write:async bytes=>{sent.push(Buffer.from(bytes).toString())},releaseLock(){}})},
    };
    const context={window:{},navigator:{serial:{requestPort:async()=>port}},isSecureContext:true,
      TextEncoder,TextDecoder,setTimeout,clearTimeout,setInterval,clearInterval,
      fetch:()=>assert.fail('Wi-Fi tidak boleh masuk HTTP')};
    runInNewContext(script+'\nguardSession = '+JSON.stringify({role,source,deviceId:'esp32-01'}),context);
    const result=JSON.parse(await context.window.guardCall('#wifi','save',
      JSON.stringify({ssid:'Uji',password:'sample-only'})));
    assert.equal(sent.length,expected);
    assert.equal(opened,closed);
    assert.ok(!JSON.stringify(result).includes('sample-only'));
    if(expected===2) {
      assert.ok(result.saved && result.broker);
      assert.equal(sent[1],'LPG1 SET '+nonce+' 556a69 '+Buffer.from('sample-only').toString('hex')+'\n');
    } else assert.ok(result.error);
  }
});
