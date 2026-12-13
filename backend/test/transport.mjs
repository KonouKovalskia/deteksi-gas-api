// Broker and certificates exist only for this test. No live device or .env.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { once } from 'node:events';
import { connectAsync } from 'mqtt';
import { createApp } from '../src/server.js';
import { Guard } from '../src/guard.js';
import { Simulator } from '../src/simulator.js';

const host = '127.0.0.1';
const dir = mkdtempSync(join(tmpdir(), 'guard-qa-'));
const infra = name => readFileSync(new URL('../../infra/'+name, import.meta.url), 'utf8');
const bin = name => process.env.MOSQUITTO_BIN ? join(process.env.MOSQUITTO_BIN, name) : name;
const run = (exe,args) => execFileSync(exe,args,{cwd:dir,windowsHide:true,stdio:'pipe'});
const secret = () => randomBytes(24).toString('hex');
const pw = {operator:secret(), viewer:secret(), api:secret(), board:secret()};
const port = 28000 + Math.floor(Math.random()*12000), web = port + 1;
const origin = 'https://'+host+':'+web;
const url = 'mqtts://'+host+':'+port, root='lpg/v1/esp32-01/';
let app, broker, device, sim, brokerLog='';
const until = async (predicate, title) => {
  for(let i=0;i<160;i++) {
    if(predicate())return;
    if(broker && broker.exitCode!==null)throw Error('Broker berhenti: '+brokerLog);
    await pause(50);
  }
  throw Error('Batas waktu: '+title+' '+brokerLog);
};
try {
  run('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=IP:127.0.0.1,DNS:localhost','-keyout','broker.key','-out','broker.crt']);
  // No passwords on the command line. Convert this one-time file to hashes.
  writeFileSync(join(dir,'passwd'),'esp32-01:'+pw.board+'\nguard-api:'+pw.api+'\n',{mode:0o600});
  run(bin('mosquitto_passwd'),['-U','passwd']);
  const acl = infra('acl').replaceAll('lpg/v1/','qa/lpg/v1/');
  writeFileSync(join(dir,'acl'),acl);
  const conf=infra('mosquitto.conf').replace('listener 8883 127.0.0.1','listener '+port+' 127.0.0.1\nmount_point qa/');
  assert.ok(conf.includes('listener '+port+' 127.0.0.1'));
  writeFileSync(join(dir,'qa.conf'),conf);
  broker = spawn(bin('mosquitto'),['-c','qa.conf','-v'],{cwd:dir,windowsHide:true,stdio:['ignore','pipe','pipe']});
  for(const stream of [broker.stderr,broker.stdout])stream.on('data',d=>brokerLog=(brokerLog+d).slice(-1300));
  await once(broker,'spawn');
  const ca = readFileSync(join(dir,'broker.crt'));
  const env = {MODE:'live', BIND:host, ORIGIN:origin, LOCATION:'[UJI] Broker terisolasi',
    LIVE_OPERATOR_PASSWORD:pw.operator, LIVE_VIEWER_PASSWORD:pw.viewer,
    HTTPS_KEY:join(dir,'broker.key'), HTTPS_CERT:join(dir,'broker.crt'),
    LIVE_MQTT_URL:url, LIVE_MQTT_CA:join(dir,'broker.crt'), LIVE_MQTT_USER:'guard-api',LIVE_MQTT_PASSWORD:pw.api};
  app=await createApp({env});
  await app.listen();
  await until(()=>app.g.pathReady,'backend MQTT TLS');
  let cookie='',csrf='';
  const http = (path,data) => new Promise((resolve,reject)=>{
    const req=request(origin+'/api/v1'+path,{ca, rejectUnauthorized:true,method:data?'POST':'GET',
      headers:{origin,cookie,'content-type':'application/json','x-csrf-token':csrf}},res=>{
        if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0];
        let text='';
        res.on('data',d=>text+=d);
        res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));
      });
    req.on('error',reject);
    req.setTimeout(5000,()=>req.destroy(Error('HTTPS timeout')));
    req.end(data?JSON.stringify(data):undefined);
  });
  csrf=(await http('/session')).body.csrf;
  const login=await http('/session',{name:'operator',password:pw.operator});
  assert.equal(login.status,200);
  csrf=login.body.csrf;
  assert.equal((await http('/sim/scenario',{scenario:'gas'})).status,404);
  console.log('PASS Fastify HTTPS, login, isolasi endpoint simulator');
  const opts={ca,rejectUnauthorized:true,username:'esp32-01',password:pw.board,clean:true,reconnectPeriod:0,connectTimeout:2500};
  await assert.rejects(connectAsync(url,{...opts,password:secret()}));
  await assert.rejects(connectAsync(url,{...opts,ca:undefined}));
  console.log('PASS autentikasi MQTT, penolakan CA dan kata sandi tidak sah');
  sim = new Guard();
  const src = new Simulator(sim);
  let base={schemaVersion:1,deviceId:'esp32-01',bootId:randomUUID(),linkId:randomUUID()};
  const messages=[];
  const connectDevice=async()=>{
    device=await connectAsync(url,{...opts,will:{topic:root+'presence',payload:JSON.stringify({...base,status:'offline'}),qos:1,retain:true}});
    device.on('message',(topic,bytes,packet)=>messages.push({topic,p:JSON.parse(bytes),qos:packet.qos,retain:packet.retain}));
    await device.subscribeAsync([root+'commands',root+'event-receipt'],{qos:1});
    await device.publishAsync(root+'presence',JSON.stringify({...base,status:'online'}),{qos:1,retain:true});
  };
  await connectDevice();
  const publish=(kind,p,qos=1)=>device.publishAsync(root+kind,JSON.stringify(p),{qos,retain:false});
  const frame=seq=>({...src.state(),...base,seq,firmwareVersion:'qa-fixture'});
  await publish('telemetry',frame(1),0);
  await until(()=>app.g.online,'telemetri pertama');
  const path='/devices/esp32-01';
  assert.equal((await http(path+'/snapshot')).body.telemetry.seq,1);
  await publish('commands',{commandId:'forbidden'});
  await pause(120);
  assert.equal(messages.length,0,'ACL harus melarang perangkat mengirim perintah');
  const req={type:'BUZZER_TEST',requestId:randomUUID()};
  const result=await http(path+'/commands',req);
  assert.equal(result.status,202);
  assert.equal((await http(path+'/commands',req)).body.commandId,result.body.commandId);
  await until(()=>messages.length===1,'command');
  const {p:cmd,qos,retain}=messages[0];
  assert.equal(qos,1);
  assert.equal(retain,false);
  assert.equal(cmd.targetLinkId,base.linkId);
  assert.equal(Date.parse(cmd.expiresAt)-Date.parse(cmd.issuedAt),5000);
  await publish('command-result',{...base,commandId:cmd.commandId,status:'APPLIED',reason:'OK',outputs:{...frame(2).outputs,buzzer:'test'}});
  await until(()=>app.g.latest.status==='APPLIED','result');
  console.log('PASS ACL, telemetri, kontrol 5 detik, QoS 1, deduplikasi dan konfirmasi');
  src.scenario('keduanya');
  const snap=frame(3);
  const e={...base,seq:3,type:'ALARM_STARTED',eventId:randomUUID(),clockSynced:true,sampledAt:snap.sampledAt,alarm:snap.alarm,snapshot:snap,replay:false};
  await publish('events',e);
  await publish('events',e);
  await until(()=>messages.filter(m=>m.p.eventId===e.eventId).length===2,'receipt duplikat');
  assert.equal(app.g.events({kind:'Alarm'}).items.length,1);
  assert.equal((await http('/incidents/'+snap.alarm.incidentId+'/ack',{})).status,200);
  assert.equal(app.g.last.outputs.buzzer,'alarm');
  await device.endAsync(true);
  await until(()=>!app.g.online,'Last Will');
  assert.equal((await http(path+'/commands',{...req,requestId:randomUUID()})).status,503);
  base={...base,linkId:randomUUID()};
  await connectDevice();
  await publish('telemetry',frame(4),0);
  await until(()=>app.g.online && app.g.last.seq===4,'reconnect');
  await pause(250);
  assert.equal(messages.filter(m=>m.topic.endsWith('/commands')).length,1);
  assert.equal(app.g.active.incidentId,snap.alarm.incidentId);
  console.log('PASS event + receipt, ACK, Last Will, penolakan offline dan reconnect tanpa replay');
} catch (error) {
  console.error(error.message.split('Command failed:')[0] || 'Gagal menyiapkan berkas uji');
  process.exitCode=1;
} finally {
  if(device?.connected)await device.endAsync(true);
  if(app)await app.close();
  if(sim)sim.db.close();
  if(broker?.pid && broker.exitCode===null) {
    const done=once(broker,'exit');
    broker.kill();
    await done;
  }
  rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
