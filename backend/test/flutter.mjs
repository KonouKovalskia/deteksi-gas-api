// Test the actual Flutter release through Fastify, without a physical device.
import { chromium } from 'playwright-core';
import { createApp } from '../src/server.js';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';

assert.ok(existsSync('../dashboard/build/web/main.dart.js'), 'Bangun Flutter Web terlebih dahulu');
const dir = '../qa-output';
mkdirSync(dir,{recursive:true});
const app = await createApp({env:{ORIGIN:'http://127.0.0.1:8797'}});
await app.listen();
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync']});
const result = {browser:browser.version(),at:new Date().toISOString(),pages:[],actions:[],errors:[]};
const page = await browser.newPage({viewport:{width:1440,height:960},hasTouch:true});
await page.context().route('**/*', route => new URL(route.request().url()).origin === app.origin
  ? route.continue() : route.abort());
page.setDefaultTimeout(8500);
const accessible = () => page.locator('body').ariaSnapshot();
const wait = async (text) => {
  for (let n=0;n<70;n++) {
    if ((await accessible()).includes(text)) return;
    await pause(130);
  }
  throw Error('Tidak muncul: '+text+' pada '+new URL(page.url()).pathname);
};
const show = async (name,shot=true) => {
  await pause(450);
  const viewport=page.viewportSize();
  const scroll=await page.evaluate(()=>document.documentElement.scrollWidth);
  assert.ok(scroll<=viewport.width);
  if(shot) await page.screenshot({path:dir+'/flutter-'+name+'.png'});
  result.pages.push({name,...viewport,scroll,path:new URL(page.url()).pathname});
  console.log('OK',name);
};
const activate = async () => {
  const trigger=page.locator('flt-semantics-placeholder').first();
  await trigger.waitFor({state:'attached'});
  await trigger.evaluate(el=>el.click());
};
const click = async (name,role='button') => {
  const target=page.getByRole(role,{name,exact:true}).first();
  await target.waitFor({state:'attached'});
  await target.click({force:true});
};
const scenario = async (name) => {
  const response=await page.evaluate(async scenario=>JSON.parse(await window.guardCall('/sim/scenario','POST',JSON.stringify({scenario}))),name);
  assert.equal(response.error,undefined);
};
try {
  page.on('pageerror',e=>result.errors.push(e.message.slice(0,150)));
  page.on('console',m=>{if(m.type()==='error') {console.log(m.text().slice(0,250));result.errors.push(m.text().slice(0,150))}});
  page.on('response',r=>{if(r.status()>=400)result.errors.push(r.status()+' '+new URL(r.url()).pathname)});
  await page.goto(app.origin);
  await page.waitForURL('**/masuk*');
  await activate();
  await wait('Nama pengguna');
  await show('login');
  await page.getByRole('textbox').first().click({force:true});
  await pause(280);
  await page.keyboard.type('operator');
  await page.keyboard.press('Tab');
  await pause(350);
  await page.keyboard.type('operator-demo');
  await page.keyboard.press('Enter');
  await wait('Tidak ada alarm aktif');
  await wait('Min ');
  result.actions.push('Login operator dengan keyboard');
  result.workers=await page.evaluate(async()=> (await navigator.serviceWorker.getRegistrations()).map(r=>new URL(r.active.scriptURL).pathname));
  assert.deepEqual(result.workers,['/sw.js']);
  for(const width of process.argv.includes('--alarms') ? [320] : [1440,1024,768,390,320]) {
    await page.setViewportSize({width,height:width<600?844:960});
    await wait('STATUS PEMANTAUAN');
    await show('monitor-'+width);
    if(width===1440) {
      for(const range of [1,15,5]){
        const req=page.waitForResponse(r=>r.url().includes('/samples?range='+range+'m'));
        await click(range+' menit','checkbox');
        assert.equal((await req).status(),200);
        await wait('Min ');
      }
      await page.getByRole('button',{name:/Grafik gas/}).first().tap({force:true});
      await wait('Terkini');
      await click('Terkini');
      result.actions.push('Grafik 1/5/15 menit dan sentuhan');
      await click('Api');
      await wait('Grafik api');
      await click('Tampilkan ambang');
      await wait('Sembunyikan ambang');
      await click('Lihat tabel sampel');
      await wait('Api ADC');
      await show('tren-api');
      await click('Tutup tabel');
      await click('Gas');
      await wait('dari acuan');
      result.actions.push('Ganti kanal, acuan gas, ambang dan tabel');
    }
    await click('Riwayat');
    await wait('Semua');
    await show('riwayat-'+width,[390,1440].includes(width));
    await click('Perangkat');
    await wait('Diagnostik');
    await show('perangkat-'+width,[390,1440].includes(width));
    if(width===1440) {
      await click('Uji buzzer');
      await wait('Konfirmasi');
      await page.keyboard.press('Escape');
      await pause(380);
      assert.equal(app.g.latest,null);
      for(const type of ['Uji buzzer','Uji relay','Hentikan keluaran uji']){
        await click(type);
        await wait('Konfirmasi');
        await pause(330);
        await click('Konfirmasi');
        await wait(type+' · Diterapkan');
        result.actions.push(type);
        await pause(type==='Uji buzzer'?2200:1300);
      }
      assert.equal(app.g.last.capabilities.benchArmed,false);
    }
    await click('Monitor');
    await wait('STATUS PEMANTAUAN');
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  await click('Perangkat');
  await wait('Diagnostik');
  await click('Wi-Fi ESP32');
  await wait('Presentasi dengan adaptor');
  await wait('sambungkan ke server mode ESP32');
  assert.doesNotMatch(await accessible(),/Kata sandi Wi-Fi/);
  await show('wifi-320');
  await page.goBack();
  await wait('Diagnostik');
  result.actions.push('Panduan Wi-Fi 320 dan blokir simulasi');
  await click('Notifikasi');
  await wait('Izin browser');
  await wait('Email · Belum diatur');
  await show('notifikasi-320');
  result.permission=await page.evaluate(()=>Notification.permission);
  await scenario('keduanya');
  await wait('Gas dan api terdeteksi');
  await show('alarm-320');
  await click('Lihat kejadian');
  await wait('Tandai sudah dilihat');
  await show('insiden-320');
  await click('Tandai sudah dilihat');
  await wait('Dilihat oleh');
  assert.equal(app.g.last.outputs.buzzer,'alarm');
  await scenario('offline');
  await wait('Status terakhir');
  await show('offline-320');
  for(const name of ['reconnect','normal','local-check','arm']) await scenario(name);
  await wait('Pulih lokal');
  await page.reload();
  await activate();
  await wait('Dilihat oleh');
  result.actions.push('Alarm lintas halaman','Detail dan ACK','Putus dan pemulihan','Muat ulang detail dari URL');
  assert.deepEqual(result.errors,[]);
  console.log('PASS',result.pages.length,'tampilan',result.actions.length,'interaksi');
} catch(e) {
  console.log((await accessible()).replaceAll('operator-demo','…').slice(-1600));
  await page.screenshot({path:dir+'/flutter-diagnostik.png'});
  result.errors.push(e.message.slice(0,200));
  throw e;
} finally {
  writeFileSync(dir+'/flutter.json',JSON.stringify(result,null,2));
  await browser.close();
  await app.close();
}
