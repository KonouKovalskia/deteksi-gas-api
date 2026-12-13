// Regression checks on the released Flutter app with an isolated in-memory simulator.
import { chromium } from 'playwright-core';
import { createApp } from '../src/server.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';

const dir = '../qa-output';
mkdirSync(dir, {recursive:true});
const app = await createApp({env:{ORIGIN:'http://127.0.0.1:8798'}});
await app.listen();
const browser = await chromium.launch({channel:'chrome',headless:true,
  args:['--disable-background-networking','--disable-sync']});
const result = {browser:browser.version(),at:new Date().toISOString(),viewports:[],checks:[],errors:[]};
const page = await browser.newPage({viewport:{width:1440,height:960},hasTouch:true});
await page.context().route('**/*', route => new URL(route.request().url()).origin === app.origin
  ? route.continue() : route.abort());
const requests=[];
page.setDefaultTimeout(6500);
page.on('pageerror',e=>result.errors.push(e.message.slice(0,150)));
page.on('request',r=>requests.push(new URL(r.url()).pathname));
page.on('response',r=>{if(r.status()>=400) result.errors.push(r.status()+' '+new URL(r.url()).pathname)});
const aria = () => page.locator('body').ariaSnapshot();
const wait = async text => {
  for(let n=0;n<80;n++) {
    if ((await aria()).includes(text)) return;
    await pause(125);
  }
  throw Error('Tidak muncul '+text);
};
const role = (name,type='button') => page.getByRole(type,{name,exact:typeof name==='string'}).first();
const click = async (name,type) => {
  await role(name,type).click({force:true});
  await pause(290);
};
const enable = async () => {
  const placeholder=page.locator('flt-semantics-placeholder').first();
  await placeholder.waitFor({state:'attached'});
  await placeholder.evaluate(el=>el.click());
};
const scenario = async scenario => {
  const response=await page.evaluate(async scenario=>JSON.parse(
    await window.guardCall('/sim/scenario','POST',JSON.stringify({scenario}))),scenario);
  assert.equal(response.error,undefined);
};
const ok = name => {result.checks.push(name);console.log('OK',name)};
const resize = async (width,height) => {await page.setViewportSize({width,height});await pause(540)};
const shot = async name => {await pause(200);await page.screenshot({path:dir+'/ux-'+name+'.png'})};
const hash = async clip => createHash('sha256').update(await page.screenshot({clip})).digest('hex').slice(0,12);
const scroll = async amount => {await page.mouse.move(600,480);await page.mouse.wheel(0,amount);await pause(550)};
try {
  await page.goto(app.origin);
  await page.waitForURL('**/masuk*');
  await enable();
  await wait('Nama pengguna');
  await pause(550);
  await page.getByRole('textbox').first().click({force:true});
  await pause(280);
  await page.keyboard.type('operator');
  await page.keyboard.press('Tab');
  await pause(350);
  await page.keyboard.type('operator-demo');
  await page.keyboard.press('Enter');
  await wait('Min ');
  for(const [width,height] of [[320,568],[360,640],[390,640],[430,932],[568,320],[768,640],[1024,768],[1440,960]]) {
    await resize(width,height);
    await wait('STATUS PEMANTAUAN');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(height<568) {
      await shot(width+'x'+height);
      result.viewports.push({width,height,landscape:true});
      continue;
    }
    const plot=await role(/Grafik gas/).boundingBox();
    const nav=await role('Monitor').boundingBox();
    assert.match(await aria(),/Posisi katup tidak terukur/);
    const bottom=Math.round((await role('1 menit','checkbox').boundingBox()).y);
    const relay=page.getByText(/Posisi katup tidak terukur/).first();
    const card=await relay.count() ? await relay.boundingBox() : null;
    if (card && card.height<200) assert.ok(card.y+card.height<= (width<600?nav.y:height));
    const limit=width<600?Math.round(nav.y):height;
    if(height>=568) {
      assert.ok(bottom<=limit,'Ringkasan terpotong '+width+' '+bottom+' '+limit);
      assert.ok(plot.y<limit,'Grafik belum terlihat di '+width);
    }
    result.viewports.push({width,height,cardBottom:card && card.height<200 ? Math.round(card.y+card.height):undefined,rangeButtonsY:bottom,chartY:Math.round(plot.y),visibleTo:limit});
    if(width<=430 || width===768) await shot(width+'x'+height);
    console.log('Viewport',width,height,bottom,Math.round(plot.y),limit);
  }
  ok('U06 · empat nilai, awal grafik dan navigasi layar pendek');
  const desktop={x:1100,y:118,width:268,height:172};
  await page.mouse.move(1108,170);await pause(310);
  const left=await hash(desktop);
  await page.mouse.move(1347,170);await pause(310);
  assert.notEqual(await hash(desktop),left);
  await page.mouse.move(5,55);
  await resize(390,640);
  const clip={x:265,y:111,width:103,height:73};
  const rest=await hash(clip);
  await page.touchscreen.tap(316,142);
  await pause(42);
  const tapped=await hash(clip);
  await pause(360);
  const settled=await hash(clip);
  result.sensor={rest,tapped,settled};
  assert.notEqual(rest,tapped);
  assert.equal(rest,settled);
  ok('U09 · tilt desktop, ketukan HP dan kembali ke pose diam');
  await click('Akun dan tampilan');
  await wait('Kurangi gerakan');
  await page.getByLabel('Kurangi gerakan',{exact:false}).first().click({force:true});
  await pause(400);
  assert.ok(await page.evaluate(()=>window.guardMotion()));
  await page.reload();await enable();await wait('STATUS PEMANTAUAN');await pause(400);
  const calm=await hash(clip);
  await page.touchscreen.tap(316,142);await pause(40);
  assert.equal(calm,await hash(clip));
  await click('Akun dan tampilan');
  assert.match(await aria(),/Kurangi gerakan.*checked/);
  await page.getByLabel('Kurangi gerakan',{exact:false}).first().click({force:true});await pause(400);
  await page.emulateMedia({reducedMotion:'reduce'});await pause(1150);
  const system=await hash(clip);
  await page.touchscreen.tap(316,142);await pause(40);
  assert.equal(system,await hash(clip));
  await page.emulateMedia({reducedMotion:'no-preference'});
  ok('U05 · preferensi browser tersimpan dan mode tenang sistem');
  await scenario('warm-up');await wait('Sensor gas sedang pemanasan');
  await shot('pemanasan');
  await scenario('clock');await wait('Jam perangkat belum sinkron');
  await scenario('normal');await scenario('arm');
  await click('Perangkat');await wait('Izin lokal aktif');
  await scenario('offline');await wait('Kondisi saat ini belum diketahui');
  assert.doesNotMatch(await aria(),/Gas · Siap|Izin lokal aktif|Buzzer Nonaktif/);
  await shot('terputus');
  await click('Monitor');await wait('ESP32 terputus');
  assert.doesNotMatch(await aria(),/Kedua sensor siap|Tidak terdeteksi/);
  await scenario('reconnect');await scenario('stale');await wait('Data tidak terkini');
  await shot('data-lama');
  await scenario('normal');await wait('Kedua sensor siap');
  ok('U01 · pemanasan, jam, putus, usia 6 detik dan sambung ulang');
  await scenario('gas');await wait('Indikasi gas terdeteksi');
  await click(/Pemberitahuan/);await wait('Aktif · Gas');
  await scenario('normal');await scenario('local-check');
  await wait('Pulih · Gas');
  assert.doesNotMatch(await aria(),/Kritis · Gas|Aktif · Gas/);
  assert.ok(app.g.snapshot().alerts[0].recoveredAt);
  await shot('pulih');
  await page.keyboard.press('Escape');await pause(420);
  ok('U02 · insiden pulih tanpa ACK saat panel terbuka');
  await resize(1440,960);
  let active=0,peak=0,count=0;
  const slow=/\/samples\?range=15m$/;
  await page.route(slow,async route=>{
    active++;peak=Math.max(peak,active);
    const response=await route.fetch();
    await pause(2750);active--;count++;
    if (!page.isClosed()) await route.fulfill({response});
  });
  await click('15 menit','checkbox');await pause(340);assert.ok(active>0);assert.doesNotMatch(await aria(),/Belum ada sampel valid/);
  await wait('Min ');await pause(3250);
  assert.ok(count>=2);assert.equal(peak,1);
  result.slow={delayMs:2750,responses:count,peak};

  const one=/\/samples\?range=1m$/;
  await page.route(one,r=>r.fulfill({json:{error:'Koneksi uji gagal'}}));
  await click('1 menit','checkbox');await wait('Grafik gagal dimuat');
  assert.doesNotMatch(await aria(),/Belum ada sampel valid/);
  await page.unroute(one);
  await click(/Grafik gagal dimuat/);await wait('Min ');
  await page.route(one,r=>r.fulfill({json:{error:'Koneksi uji gagal'}}));
  await wait('Data terakhir · Coba lagi');assert.match(await aria(),/Min /);
  await page.unroute(one);
  await click('5 menit','checkbox');await wait('Min ');
  ok('U04 · grafik lambat, kegagalan awal, coba lagi dan data terakhir');
  await pause(650);
  for(let i=0;i<54;i++) app.g.event('Perangkat','QA-ROW-'+i);
  await scenario('normal');
  await click('Riwayat');await wait('QA-ROW-53');
  await click('Perangkat','checkbox');await wait('QA-ROW-53');await pause(460);
  assert.match(await aria(), /checkbox "Perangkat" \[checked\]/);
  await scroll(7500);
  const pages = Math.ceil(app.g.events({kind:'Perangkat',limit:100}).items.length/30);
  assert.ok(pages>=2);
  for (let n=1;n<pages;n++) {
    await click('Muat lebih banyak');await pause(360);await scroll(7500);
  }
  await wait('QA-ROW-0');
  const oldest=role(/QA-ROW-0/);
  const position=await oldest.boundingBox();
  await scenario('offline');await pause(950);
  const delta=Math.abs((await oldest.boundingBox()).y-position.y);
  assert.ok(delta<3);
  result.history={pages,scrollDelta:delta};
  assert.equal((await aria()).match(/QA-ROW-/g)?.length,54);
  assert.doesNotMatch(await aria(),/Muat lebih banyak/);
  await scroll(-12000);await wait('Muat yang baru');
  await click('Muat yang baru');await wait('Perangkat terputus');
  assert.ok((await aria()).indexOf('Perangkat terputus')<(await aria()).indexOf('QA-ROW-53'));
  await scroll(12000);await wait('QA-ROW-0');
  assert.equal((await aria()).match(/QA-ROW-/g)?.length,54);
  ok('U03 · 54 entri, filter dan posisi baca bertahan saat SSE masuk');
  const before=requests.length;
  await oldest.click({force:true});await wait('Jejak perubahan');
  assert.ok(page.url().includes('jenis=kejadian'));
  assert.ok(requests.slice(before).some(p=>p.includes('/events/')));
  assert.ok(!requests.slice(before).some(p=>p.includes('/incidents/')));
  await page.reload();await enable();await wait('Jejak perubahan');
  ok('U07 · detail kejadian dan muat ulang tanpa pencarian insiden');
  await scenario('reconnect');
  await pause(450);
  const cdp=await page.context().newCDPSession(page);
  await resize(390,640);
  for(const [platform,userAgent] of [['Android','Mozilla/5.0 (Linux; Android 13) Chrome/158 Mobile'],['iPhone','Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile Safari/605.1']]){
    await click('Perangkat');await wait('Diagnostik');
    await cdp.send('Emulation.setUserAgentOverride',{userAgent,platform});
    await click('Notifikasi');
    await wait('Izin browser · Belum diminta');
    assert.equal((await aria()).includes('Tambahkan ke Layar Utama'),platform==='iPhone');
    await shot('izin-'+platform);
  }
  ok('U08 · izin Indonesia dan bantuan sesuai identitas browser emulasi');
  assert.deepEqual(result.errors,[]);
  console.log('PASS',result.checks.length,'kelompok regresi');
} catch(e) {
  console.log((await aria()).split('- group:').at(-1).slice(0,1000));
  result.errors.push(e.message.slice(0,250));
  throw e;
} finally {
  writeFileSync(dir+'/ux.json',JSON.stringify(result,null,2));
  await page.unrouteAll({behavior:'wait'});
  await browser.close();
  await app.close();
}
