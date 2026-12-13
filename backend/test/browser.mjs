import { createRequire } from 'node:module';
import { createApp } from '../src/server.js';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const dir = '../qa-output';
mkdirSync(dir, { recursive: true });
const app = await createApp({
  demo: true,
  env: { ORIGIN: 'http://127.0.0.1:8796', PREVIEW_ONLY: 'yes' },
});
await app.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const logs = [],
  errors = [];
try {
  assert.ok(app.preview, 'QA khusus pratinjau lokal.');
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, hasTouch: true });
  page.setDefaultTimeout(6500);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(app.origin);
  await page.fill('[name=name]', 'operator');
  await page.fill('[name=password]', 'operator-demo');
  await page.click('form .primary');
  await page.waitForSelector('#chart');
  const act = (key) => page.locator('[data-action="' + key + '"]').click();
  const nav = (route) => page.locator('nav a[href="' + route + '"]').click();
  const wait = (text) => page.getByText(text, { exact: false }).first().waitFor();
  const check = async (name, shot = false) => {
    const info = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      scroll: document.documentElement.scrollWidth,
      clip: [...document.querySelectorAll('button, .metric, h1, .card:not(.hero),.hero>div,nav')]
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className),
    }));
    logs.push({ name, ...info });
    if (shot) await page.screenshot({ path: dir + '/' + name + '.png', fullPage: info.width >= 768 });
    assert.ok(info.width >= info.scroll && !info.clip.length, JSON.stringify(info));
  };
  for (const width of [1440, 1024, 768, 430, 390, 360, 320]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 960 });
    await page.waitForTimeout(260);
    await check('monitor-' + width, true);
    await nav('/riwayat');
    await page.waitForSelector('#rows');
    await check('riwayat-' + width, width === 390);
    await nav('/perangkat');
    await page.waitForSelector('#controls');
    await check('perangkat-' + width, width === 390);
    await nav('/');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addStyleTag({ content: 'html{font-size:200%}' });
  await check('teks-200', true);
  await page.addStyleTag({ content: 'html{font-size:100%}' });
  await act('range:1');
  await page.waitForSelector('#point:not(:empty)');
  await page.tap('#chart');
  await page.focus('#chart');
  await page.keyboard.press('ArrowLeft');
  await nav('/perangkat');
  await act('cmd:BUZZER_TEST');
  await page.keyboard.press('Escape');
  assert.equal(app.g.latest, null);
  await act('cmd:BUZZER_TEST');
  await act('confirm:BUZZER_TEST');
  await wait('Diterapkan');
  await act('sim:gas');
  await wait('Indikasi gas');
  await act('sim:keduanya');
  await wait('Gas dan api terdeteksi');
  await check('alarm-320', true);
  await page.click('#critical a');
  await act('ack:' + app.g.active.incidentId);
  await wait('Dilihat oleh');
  assert.equal(app.g.last.outputs.buzzer, 'alarm');
  await nav('/perangkat');
  await act('sim:offline');
  await wait('Status terakhir');
  await check('offline-320');
  for (const v of ['reconnect', 'normal', 'local-check', 'arm']) await act('sim:' + v);
  await page.setViewportSize({ width: 1440, height: 960 });
  await nav('/');
  await page.waitForTimeout(280);
  await check('monitor-aktif', true);
  await act('alerts');
  await page.click('dialog a[href*="notifikasi"]');
  await wait('VAPID');
  await nav('/perangkat');
  // Measure confirmation click -> rendered state and scenario click -> banner.
  // The normal simulator still travels through HTTP, SQLite and SSE.
  const perf = {
    bannerMs: [],
    stopMs: [],
    environment: browser.version(),
    start: new Date().toISOString(),
  };
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (let trial = 0; trial < 20; trial++) {
    const observation = await page.evaluate(async () => {
      const click = (key) => document.querySelector('[data-action="' + key + '"]').click();
      async function until(predicate) {
        const start = performance.now();
        while (!predicate()) {
          if (performance.now() - start > 5000) throw Error('UI timeout');
          await new Promise((r) => requestAnimationFrame(r));
        }
      }
      const visible = () => document.querySelector('#critical').textContent;
      const status = () => document.querySelector('#result').textContent;
      const start = performance.now();
      click('sim:gas');
      await until(() => visible().includes('Indikasi gas'));
      const banner = performance.now() - start;
      click('sim:normal');
      await until(() => visible().includes('terkunci'));
      click('sim:local-check');
      await until(() => !visible());
      click('cmd:OUTPUT_STOP');
      const confirmed = performance.now();
      click('confirm:OUTPUT_STOP');
      await until(() => status().includes('Diterima backend'));
      await until(() => status().includes('Diterapkan'));
      return [banner, performance.now() - confirmed];
    });
    perf.bannerMs.push(Math.round(observation[0]));
    perf.stopMs.push(Math.round(observation[1]));
  }
  const p95 = (values) => values.slice().sort((a, b) => a - b)[Math.ceil(0.95 * values.length) - 1];
  perf.p95 = { banner: p95(perf.bannerMs), stop: p95(perf.stopMs) };
  perf.end = new Date().toISOString();
  perf.animation = await page.evaluate(async () => {
    const frames = [];
    const start = performance.now();
    let prev = start;
    const a = document
      .querySelector('nav .here i')
      .animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(1.15)' }, { transform: 'scaleX(1)' }], {
        duration: 245,
        iterations: 4,
      });
    while (a.playState === 'running') {
      const t = await new Promise((r) => requestAnimationFrame(r));
      if (t > prev) frames.push(t - prev);
      prev = t;
    }
    return {
      frames: frames.length,
      elapsedMs: Math.round(performance.now() - start),
      maxFrameMs: Math.round(Math.max(...frames)),
    };
  });
  console.log(perf.p95, perf.animation);
  writeFileSync(dir + '/latensi.json', JSON.stringify(perf, null, 2));
  await act('logout');
  await page.waitForSelector('form');
  await page.fill('[name=name]', 'pemantau');
  await page.fill('[name=password]', 'pemantau-demo');
  await page.click('form .primary');
  await page.waitForSelector('#chart');
  await nav('/perangkat');
  await page.waitForSelector('#controls button');
  assert.equal(await page.locator('#controls button:enabled').count(), 0);
  assert.equal(await page.locator('button[data-action^="sim:"]').count(), 0);
  await page.context().grantPermissions([], { origin: app.origin });
  await page.click('a[href*="notifikasi"]');
  await wait('Izin');
  const permission = await page.evaluate(() => Notification.permission);
  logs.push({ test: 'Web Push', permission, observed: await page.locator('#page p').innerText() });
  if (permission === 'denied') await wait('Izin ditolak');
  assert.deepEqual(errors, []);
  console.log('PASS', browser.version(), logs.length, 'layouts', errors);
} finally {
  writeFileSync(dir + '/qa.json', JSON.stringify({ version: browser.version(), logs, errors }, null, 2));
  await browser.close();
  await app.close();
}
