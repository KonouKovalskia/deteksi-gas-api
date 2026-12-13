// Offline integration fixture. The live server only serves dashboard/build/web.
const $ = (s) => document.querySelector(s),
  root = $('#root'),
  modal = $('#dialog');
const safe = (s) =>
  String(s ?? '—')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;');
const icons = {
  home: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
  device: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  bell: 'M5 16q2-2 2-7a5 5 0 0 1 10 0q0 5 2 7Z M10 20q2 2 4 0',
  exit: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  gas: 'M3 7h8a2 2 0 1 0-2-2M2 12h17a3 3 0 1 0-3-3M4 17h10a2 2 0 1 1-2 2',
  api: 'M12 2c2 6 9 7 8 13a8 8 0 0 1-16 0c0-3 2-5 4-7l1 4q4-4 3-10zM12 14q-6 7 0 7t0-7z',
  sound: 'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q6 7 0 14',
  relay: 'M8 6h8a6 6 0 0 1 0 12H8A6 6 0 0 1 8 6zM8 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4',
  shield: 'M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6',
  wifi: 'M2 8q10-9 20 0M5 12q7-6 14 0m-11 4q4-4 8 0m-4 4h.1',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  right: 'M5 12h14m-6-6 6 6-6 6',
  alert: 'M12 2 2 21h20ZM12 9v5m0 3v.1',
};
const icon = (k) =>
  `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[k]}"/></svg>`;
const btn = (caption, key, cls = '', attr = '') =>
  `<button data-action="${key}" class="${cls}" ${attr}>${caption}</button>`;
const clock = (time, day = false) =>
  time
    ? new Date(time)
        .toLocaleString('id-ID', {
          timeZone: 'Asia/Jakarta',
          ...(day ? { day: 'numeric', month: 'short' } : {}),
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
        .replaceAll('.', ':') + ' WIB'
    : '—';
const labels = {
  gas: 'Gas',
  flame: 'Api',
  ALARM_STARTED: 'Alarm terdeteksi',
  ALARM_CAUSE_ADDED: 'Pemicu bertambah',
  TRIGGER_CHANGED: 'Pemicu berubah',
  SIGNAL_CLEARED: 'Pemicu reda',
  ACK: 'Sudah dilihat',
  RECOVERED_LOCAL: 'Pulih secara lokal',
  ONLINE: 'Perangkat terhubung',
  OFFLINE: 'Perangkat terputus',
  BOOT: 'Perangkat menyala',
  SENSOR_READY: 'Sensor siap',
  SENSOR_WARMING: 'Sensor memanas',
  SENSOR_FAULT: 'Gangguan sensor',
  BUZZER_TEST: 'Uji buzzer',
  RELAY_TEST: 'Uji relay',
  OUTPUT_STOP: 'Hentikan keluaran uji',
  PENDING: 'Diterima backend',
  APPLIED: 'Diterapkan',
  REJECTED: 'Ditolak',
  TIMED_OUT: 'Belum terkonfirmasi',
  BLOCKED: 'Diblokir',
  off: 'Nonaktif',
  test: 'Uji',
  alarm: 'Alarm',
  warming: 'Pemanasan',
  fault: 'Gangguan',
  ready: 'Siap',
};
const scenarios = {
  normal: 'Normal',
  'warm-up': 'Pemanasan',
  gas: 'Gas',
  api: 'Api',
  keduanya: 'Keduanya',
  fault: 'Gangguan',
  'warm-fire': 'Api saat pemanasan',
  clock: 'Jam tidak sinkron',
  stale: 'Hentikan sampel',
  offline: 'Putus',
  reconnect: 'Sambungkan',
  reboot: 'Reboot',
  'local-check': 'Pemeriksaan lokal',
  arm: 'Izinkan uji lokal',
  reject: 'Tolak perintah',
  timeout: 'Tanpa respons',
  late: 'Respons terlambat',
};
const label = (x) => labels[x] || safe(x),
  causes = (x) => x.map(label).join(' dan ');
let u,
  d,
  t,
  i,
  online = false,
  age = 0,
  offset = 0,
  stale = true,
  range = 5,
  items = [],
  selected,
  kind = '',
  day = '',
  cursor,
  toastTimer,
  seen,
  historyRequest = 0;
const pendingRanges = new Set(), queuedRanges = new Set();
const incidentState = x => x.historical ? 'Historis' : x.recoveredAt ? 'Pulih'
  : stale ? 'Aktif saat data terakhir' : 'Aktif';
const req = guardRequest,
  dev = '/devices/sim-01',
  path = () => location.pathname;
function toast(s) {
  const o = $('output');
  o.textContent = s;
  o.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (o.hidden = true), 3500);
}
function render(id, s) {
  const el = $(id);
  if (el && el.innerHTML !== s) el.innerHTML = s;
}
function title() {
  if (i)
    return !i.activeTriggers.length
      ? 'Alarm masih terkunci'
      : i.activeTriggers.length === 2
        ? 'Gas dan api terdeteksi'
        : i.activeTriggers[0] === 'gas'
          ? 'Indikasi gas terdeteksi'
          : 'Api terdeteksi';
  if (!d.online || age >= 15) return 'ESP32 terputus';
  if (stale) return 'Data tidak terkini';
  if (t.gas.health === 'warming') return 'Sensor gas sedang pemanasan';
  if (t.gas.health !== 'ready') return 'Pembacaan belum bisa diverifikasi';
  return 'Tidak ada alarm aktif';
}
const row = (e, link = true) =>
  `<${link ? 'a href="/riwayat/' + (e.kind === 'Alarm' ? e.ref : e.eventId + '?jenis=kejadian') + '"' : 'div'} class="row"><i class="${e.kind === 'Alarm' ? 'danger' : 'ok'}">${icon(e.kind === 'Alarm' ? 'alert' : e.kind === 'Kontrol' ? 'relay' : 'device')}</i><div>${label(e.type)}${e.channel || e.action ? ' · ' + label(e.channel || e.action) : e.alarm ? ' · ' + causes(e.alarm.causes) : ''}<em>${clock(e.receivedAt, true)}${e.late ? ' · Terlambat' : ''}</em></div>${link ? icon('right') : ''}</${link ? 'a' : 'div'}>`;
function sensor() {
  let dots = '',
    ribs = '',
    pins = '';
  for (let y = -9; y <= 9; y++)
    for (let x = -9; x <= 9; x++)
      if (x * x + y * y < 87) dots += `<circle cx="${x * 5}" cy="${y * 5}" r="1.6"/>`;
  for (let j = 0; j < 16; j++)
    ribs += `<path d="M85 ${78 + j * 3}a54 25 0 0 0 108 0" stroke="#112832" stroke-opacity=".42" fill="none"/>`;
  for (let j = 0; j < 6; j++)
    pins += `<rect x="${225 + j * 8}" y="${141 - j * 4}" width="8" height="27" fill="url(#gold)"/>`;
  return `<svg id="module" viewBox="0 0 360 230" aria-hidden="true"><defs>
 <linearGradient id="metal"><stop stop-color="#556977"/><stop offset=".19" stop-color="#edffff"/><stop offset=".42" stop-color="#8da6b0"/><stop offset=".77" stop-color="#374850"/><stop offset="1" stop-color="#c4dbdf"/></linearGradient>
 <linearGradient id="gold"><stop stop-color="#a46d31"/><stop offset=".5" stop-color="#ffdfa3"/><stop offset="1" stop-color="#966537"/></linearGradient>
 <linearGradient id="board" x2="1" y2="1"><stop stop-color="#39938b"/><stop offset="1" stop-color="#103b44"/></linearGradient>
 <filter id="glow"><feGaussianBlur stdDeviation="6"/></filter></defs>
 <path d="M42 150l124-61 148 37v12l-123 66-149-41Z" fill="#0b242b" stroke="#43757a"/>
 <path d="M42 150l128-66 144 42-123 65Z" fill="url(#board)" stroke="#89d8bc"/>
 <path d="M72 150l121 33 84-45m-97-45 113 35-93 50-113-29" fill="none" stroke="#74b5a7" opacity=".6"/>
 ${pins}<path d="M208 139l59-31 15 7v13l-59 31-15-6Z" fill="#15232c" stroke="#69858b"/>
 <path d="M108 132l60-31 51 15v16l-60 32-51-16Z" fill="#162d34"/>
 <ellipse cx="139" cy="138" rx="61" ry="29" fill="#111c23" stroke="#556875" stroke-width="4"/>
 <path d="M85 70v59a54 25 0 0 0 108 0V70" fill="url(#metal)"/>${ribs}
 <ellipse cx="139" cy="71" rx="56" ry="27" fill="#8096a0" stroke="url(#metal)" stroke-width="6"/>
 <ellipse cx="139" cy="69" rx="53" ry="24" fill="#dbe6e6"/>
 <g transform="translate(139 69) scale(1 .46)" fill="#253945">${dots}</g>
 <circle cx="198" cy="164" r="14" fill="#54ffb6" filter="url(#glow)"/><ellipse cx="198" cy="164" rx="8" ry="4" fill="#bbffe1"/>
 <g fill="#101d20" stroke="#dfbf7d" stroke-width="3"><ellipse cx="59" cy="149" rx="6" ry="3"/><ellipse cx="292" cy="127" rx="6" ry="3"/></g></svg>`;
}
function login() {
  root.innerHTML = `<div id="login"><form class="card"><div class="brand"><img src="/icon-192.png" alt="">LPG Guard</div><div class="flex"><span class="tag">${icon('pulse')} Simulasi · data uji</span></div><h2>Masuk ke monitor</h2><label>Nama pengguna<input name="name" autocomplete="username" required></label><label>Kata sandi<span class="flex"><input type="password" name="password" autocomplete="current-password" required>${btn('Lihat', 'reveal', '', 'type="button"')}</span></label><p class="danger" role="alert"></p><button class="primary">Masuk</button><small>Pratinjau lokal · akun simulasi<br>operator / operator-demo<br>pemantau / pemantau-demo</small></form></div>`;
  $('form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const b = f.querySelector('.primary');
    b.disabled = true;
    try {
      u = await req('/session', 'POST', Object.fromEntries(new FormData(f)));
      connect();
    } catch (err) {
      f.querySelector('p').textContent = err.message;
    } finally {
      b.disabled = false;
    }
  };
}
function connect() {
  if (path() === '/masuk') history.replaceState({}, '', '/');
  root.innerHTML = `<nav>${['/', '/riwayat', '/perangkat'].map((p, n) => `${n === 0 ? '<img src="/icon-192.png" alt="">' : ''}<a href="${p}"><i>${icon(['home', 'history', 'device'][n])}</i>${['Monitor', 'Riwayat', 'Perangkat'][n]}</a>`).join('')}</nav><main><div id="wrap"><header><div class="brand">LPG Guard</div><div class="flex"><span class="tag">${icon('pulse')} Simulasi · data uji</span><a id="connection" href="/perangkat"></a>${btn(icon('bell'), 'alerts', '', 'aria-label="Pemberitahuan"') + btn(icon('exit'), 'logout', '', 'aria-label="Keluar"')}</div></header><div id="critical" role="alert"></div><div id="page">Menyambungkan…</div></div></main>`;
  guardListen((type, json) => {
    if (type === 'logout') return location.reload();
    online = type !== 'offline';
    if (!online) {
      update();
      return;
    }
    d = JSON.parse(json);
    t = d.telemetry;
    i = d.incident;
    offset = Date.parse(d.serverTime) - Date.now();
    if (!seen) {
      page();
    } else if (path() === '/') samples();
    else if (path().startsWith('/riwayat') && (seen !== d.recent[0]?.eventId || type === 'snapshot')) {
      if (path() === '/riwayat') render('#refresh', 'Muat yang baru');
      else historyPage();
    }
    seen = d.recent[0]?.eventId;
    update();
  });
}
function page() {
  if (!d) return;
  modal.close();
  window.scrollTo(0, 0);
  document
    .querySelectorAll('nav a')
    .forEach((a) =>
      a.classList.toggle('here', a.pathname === '/' ? path() === '/' : path().startsWith(a.pathname)),
    );
  if (path() === '/') {
    render(
      '#page',
      `<div class="stack"><section class="card hero"><div><div class="kicker flex ok">${icon('shield')} STATUS PEMANTAUAN</div><h1 id="title"></h1><div id="age" class="sub"></div></div>${sensor()}</section>
 <div class="grid" id="metrics"></div><div class="split"><section class="card stack"><div class="between"><h2>Tren gas</h2><div class="flex" id="range">${[1, 5, 15].map((m) => btn(m + ' menit', 'range:' + m)).join('')}</div></div>
 <div class="between"><small id="summary"></small><em id="point" aria-live="polite"></em></div><canvas id="chart" tabindex="0" aria-label="Sampel gas, gunakan tombol panah"></canvas></section>
 <section class="card"><div class="between"><h2>Kejadian terakhir</h2><a href="/riwayat" class="button flat">Riwayat ${icon('right')}</a></div><div id="recent"></div></section></div>
 <div class="between"><small id="readiness"></small><a class="button" href="/perangkat">Buka perangkat ${icon('right')}</a></div></div>`,
    );
    const mod = $('#module');
    mod.onpointermove = (e) => {
      if (!i && !stale && !reduceMotion() && e.pointerType === 'mouse')
        mod.style.transform =
          'perspective(500px) rotateY(' +
          ((e.clientX - mod.getBoundingClientRect().left) / mod.clientWidth - 0.5) * 10 +
          'deg)';
    };
    mod.onclick = () => {
      if (!i && !stale && !reduceMotion()) {
        mod.getAnimations().forEach(a=>a.cancel());
        mod.animate([{transform:'none'}, {transform:'perspective(500px) translateY(-4px) rotateY(6deg)'},
          {transform:'none'}], {duration:220,easing:'ease-in-out'});
      }
    };
    mod.onpointerleave = () => (mod.style.transform = '');
    samples();
  } else if (path() === '/perangkat') {
    if (location.search.includes('notifikasi')) settings();
    else
      render(
        '#page',
        `<div class="stack"><div class="between"><h1>Perangkat</h1><a href="/perangkat?tab=notifikasi" class="button">Notifikasi</a></div><div class="card stack" id="diag"></div><div class="card stack"><h2>Kontrol meja</h2><div id="result"></div><div id="controls" class="stack"></div></div>
 ${
   u.role === 'operator'
     ? `<section class="card stack"><h2>Skenario uji</h2><small>Setelah alarm pilih Normal, Pemeriksaan lokal, lalu Izinkan uji lokal. Hanya untuk simulasi.</small><div class="flex">${Object.entries(
         scenarios,
       )
         .map(([k, v]) => btn(v, 'sim:' + k))
         .join('')}</div></section>`
     : ''
 }</div>`,
      );
  } else historyPage();
  update();
}
function update() {
  if (!d || !t) return;
  age = Math.max(0, Math.floor((Date.now() + offset - Date.parse(t.receivedAt)) / 1000));
  stale = !online || !d.online || age >= 6;
  const o = t.outputs,
    relay = o.relayEnergized ? 'Aktif' : 'Nonaktif',
    ageText = `${stale ? 'Status terakhir · ' : ''}${age} dtk lalu · ${clock(t.receivedAt)}`;
  document.body.classList.toggle('alarm', !!i);
  if (i || stale) $('#module')?.getAnimations().forEach(a=>a.cancel());
  if (modal.open && modal.className === 'panel') render('#alerts', alertRows());
  render(
    '#connection',
    `<span class="tag ${stale ? 'warn' : 'ok'}">${icon('wifi')}${!online ? 'Menyambung kembali' : !d.online || age >= 15 ? 'Terputus' : stale ? 'Data tidak terkini' : 'Terhubung'}</span>`,
  );
  render(
    '#critical',
    i
      ? `<div class="between"><b class="danger">${icon('alert')} ${title()}${i.activeTriggers.length ? '' : ' · ' + causes(i.causes)} · ${safe(d.location)} · ${clock(i.openedAt)} ${stale ? '· Status terakhir' : ''}</b><a class="button" href="/riwayat/${i.incidentId}">Lihat kejadian</a></div>`
      : '',
  );
  render('#title', title());
  render('#age', safe(d.location) + ' · sim-01 · ' + ageText + (!stale && !t.clockSynced ? ' · Jam perangkat belum sinkron' : ''));
  render(
    '#metrics',
    [
      ['gas', 'Gas', t.gas.rawAdc ?? '—', stale ? 'ADC terakhir' : 'ADC mentah · ' + label(t.gas.health), '--m'],
      [
        'api',
        'Api',
        stale || t.flame.detected == null ? 'Belum diketahui' : t.flame.detected ? 'Terdeteksi' : 'Tidak terdeteksi',
        (t.flame.rawAdc ?? '—') + (stale ? ' ADC terakhir' : ' ADC mentah'),
        '--w',
      ],
      ['sound', 'Buzzer', stale ? 'Belum diketahui' : label(o.buzzer), stale ? 'Terakhir · ' + label(o.buzzer) : 'Keluaran firmware', '--b'],
      ['relay', 'Keluaran relay', stale ? 'Belum diketahui' : relay, 'Posisi katup tidak terukur', '--sub'],
    ]
      .map(
        ([k, name, v, desc, color]) =>
          `<section class="card metric"><div class="flex"><i style="color:var(${color})">${icon(k)}</i><b>${name}</b></div><div class="value ${k === 'gas' ? 'mono' : ''}">${v}</div><small>${desc}</small></section>`,
      )
      .join(''),
  );
  render('#recent', d.recent.map((e) => row(e)).join('') || 'Belum ada kejadian tercatat');
  render(
    '#readiness',
    u.role !== 'operator'
      ? 'Pemantau · hanya baca'
      : stale
        ? 'Data tidak terkini'
        : d.controls.BUZZER_TEST || 'Uji meja tersedia',
  );
  render(
    '#diag',
    stale ? `<h2>Diagnostik · ${safe(d.location)}</h2><div>Kondisi saat ini belum diketahui<br>${ageText}<br>Gas ${t.gas.rawAdc ?? '—'} ADC · Api ${t.flame.rawAdc ?? '—'} ADC<br>Keluaran terakhir · Buzzer ${label(o.buzzer)} · Relay ${relay}<br>Posisi katup tidak terukur</div>` :
    `<h2>Diagnostik · ${safe(d.location)}</h2><div>sim-01 · ${ageText}<br>Firmware ${t.firmwareVersion} · RSSI ${t.rssiDbm} dBm · Uptime ${Math.floor(t.uptimeMs / 1000)} dtk<br>Jam ${t.clockSynced ? 'sinkron' : 'belum sinkron'} · Izin lokal ${t.capabilities.benchArmed ? 'aktif' : 'terkunci'}<br>Gas ${t.gas.rawAdc ?? '—'} ADC · ${label(t.gas.health)} · baseline ${t.gas.baselineAdc} · ambang ${t.gas.thresholdAdc}<br>Api ${t.flame.rawAdc} ADC · ${label(t.flame.health)} · ambang ${t.flame.thresholdAdc}<br>Buzzer ${label(o.buzzer)} · Relay ${relay} · Posisi katup tidak terukur</div>`,
  );
  const c = d.command;
  render(
    '#result',
    c
      ? `${label(c.type)} · ${c.status === 'PENDING' && Date.now() + offset - Date.parse(c.issuedAt) >= 7000 ? 'Belum terkonfirmasi' : label(c.status)} ${c.late ? '· Terlambat' : ''} · ${clock(c.issuedAt)} ${c.reason || ''}`
      : 'Belum ada perintah',
  );
  render(
    '#controls',
    Object.entries(d.controls)
      .map(([k, r]) => {
        const why = u.role !== 'operator' ? 'Hanya operator' : stale ? 'Data tidak terkini' : r;
        return `<div class="flex">${btn(label(k), 'cmd:' + k, k === 'OUTPUT_STOP' ? 'danger' : '', why ? 'disabled' : '')}<small>${why || ''}</small></div>`;
      })
      .join(''),
  );
}

async function samples() {
  const r = range;
  if (pendingRanges.has(r)) {
    queuedRanges.add(r);
    return;
  }
  pendingRanges.add(r);
  if (!items.length) render('#summary', 'Memuat grafik…');
  document
    .querySelectorAll('#range button')
    .forEach((b) => b.classList.toggle('active', Number(b.dataset.action.split(':')[1]) === range));
  try {
    const list = await req(dev + '/samples?range=' + range + 'm');
    if (range === r && path() === '/') {
      items = list.items;
      draw();
    }
  } catch {
    if (range === r) render('#summary', btn(items.length ? 'Data terakhir · Coba lagi' : 'Grafik gagal dimuat · Coba lagi', 'retry'));
  } finally {
    pendingRanges.delete(r);
    if (queuedRanges.delete(r) && range === r && path() === '/') samples();
  }
}
function draw() {
  const c = $('#chart');
  if (!c) return;
  const w = c.clientWidth,
    h = c.clientHeight,
    k = devicePixelRatio,
    ctx = c.getContext('2d'),
    end = Date.now() + offset,
    start = end - range * 60000;
  c.width = w * k;
  c.height = h * k;
  ctx.scale(k, k);
  const valid = items.filter((p) => p.value !== null),
    v = valid.map((p) => p.value);
  if (!valid.length) {
    render('#summary', 'Belum ada sampel valid');
    render('#point', '');
    return;
  }
  const lo = Math.min(...v) - 15,
    hi = Math.max(...v) + 15;
  const x = (p) => 45 + ((w - 58) * (Date.parse(p.at) - start)) / (end - start),
    y = (p) => 12 + ((hi - p.value) / (hi - lo)) * (h - 46);
  ctx.font = '11px Plex';
  ctx.fillStyle = '#adb7be';
  ctx.strokeStyle = '#384348';
  ctx.lineWidth = 1;
  for (let a = 0; a <= 4; a++) {
    const yy = 12 + ((h - 46) * a) / 4;
    ctx.fillText(Math.round(hi - ((hi - lo) * a) / 4), 0, yy + 4);
    ctx.beginPath();
    ctx.moveTo(44, yy);
    ctx.lineTo(w - 12, yy);
    ctx.stroke();
  }
  for (let a = 0; a <= 2; a++)
    ctx.fillText(clock(start + ((end - start) * a) / 2).slice(0, 5), 30 + ((w - 70) * a) / 2, h - 6);
  const fill = ctx.createLinearGradient(0, 0, 0, h);
  fill.addColorStop(0, '#90e7b445');
  fill.addColorStop(1, '#90e7b400');
  let prev;
  for (const p of items) {
    if (p.value === null || p.gap) prev = null;
    if (p.value === null) continue;
    if (prev) {
      ctx.beginPath();
      ctx.moveTo(x(prev), y(prev));
      ctx.lineTo(x(p), y(p));
      ctx.strokeStyle = '#90e7b4';
      ctx.lineWidth = 2.3;
      ctx.stroke();
      ctx.lineTo(x(p), h - 34);
      ctx.lineTo(x(prev), h - 34);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
    prev = p;
  }
  const point = valid.find((p) => p.at === selected) || valid.at(-1);
  ctx.fillStyle = '#90e7b4';
  ctx.beginPath();
  ctx.arc(x(point), y(point), 5, 0, 7);
  ctx.fill();
  render('#point', clock(point.at) + ' · ' + point.value + ' ADC');
  render('#summary', 'ADC mentah · Min ' + Math.min(...v) + ' · Maks ' + Math.max(...v));
  c.onpointermove = c.onpointerdown = (e) => {
    selected = valid.reduce((a, b) =>
      Math.abs(x(a) - e.offsetX) < Math.abs(x(b) - e.offsetX) ? a : b,
    ).at;
    draw();
  };
  c.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      selected =
        valid[
          Math.max(
            0,
            Math.min(valid.length - 1, valid.indexOf(point) + (e.key === 'ArrowLeft' ? -1 : 1)),
          )
        ].at;
      draw();
    }
  };
}
async function historyPage(more = false) {
  const serial = ++historyRequest;
  const p = path(),
    id = p.split('/')[2];
  try {
    if (id) {
      const e = new URLSearchParams(location.search).get('jenis') === 'kejadian'
        ? await req('/events/' + id)
        : await req('/incidents/' + id).catch(err => {
          if (err.status !== 404) throw err;
          return req('/events/' + id);
        });
      if (path() !== p || serial !== historyRequest) return;
      render(
        '#page',
        `<div class="stack"><a href="/riwayat">← Riwayat</a><section class="card stack"><h2>${e.causes ? 'Insiden · ' + causes(e.causes) : label(e.type)}</h2><em>${clock(e.openedAt || e.receivedAt, true)} · sim-01</em>
 ${
   e.causes
     ? `<p>${incidentState(e)}</p><p ${e.recoveredAt || e.historical ? 'hidden' : 'class="danger"'}>Jauhi area. Hindari menyalakan atau mematikan sakelar listrik. Dari tempat aman, hubungi layanan darurat, petugas, atau pemasok gas.</p>
 <div>Gas ${e.gas?.rawAdc ?? '—'} ADC · Api ${e.flame?.rawAdc ?? '—'} ADC<br>Buzzer ${label(e.outputs?.buzzer)} · Relay ${e.outputs?.relayEnergized ? 'Aktif' : 'Nonaktif'} · Posisi katup tidak terukur</div>
 <div>${e.acknowledgedAt ? 'Dilihat oleh ' + safe(e.acknowledgedBy) + ' · ' + clock(e.acknowledgedAt, true) : u.role === 'operator' ? btn('Tandai sudah dilihat', 'ack:' + id, 'primary') : 'Pengakuan hanya untuk operator'}</div><small>Pengakuan hanya memperbarui riwayat.</small>`
     : ''
 }
 <h3>Jejak perubahan</h3>${(e.timeline.length ? e.timeline : [e]).map((x) => row(x, false)).join('')}</section></div>`,
      );
      return;
    }
    const q = new URLSearchParams();
    if (kind) q.set('kind', kind);
    if (day) q.set('day', day);
    if (more && cursor) q.set('cursor', cursor);
    const data = await req(dev + '/events?' + q);
    if (path() !== p || serial !== historyRequest) return;
    if (!more)
      render(
        '#page',
        `<section class="stack"><div class="between"><h1>Riwayat</h1><button id="refresh" data-action="refresh">Perbarui</button></div><div class="flex">${['', 'Alarm', 'Perangkat', 'Kontrol'].map((k) => btn(k || 'Semua', 'kind:' + k, kind === k ? 'active' : '')).join('')}<label>Tanggal WIB <input type="date" id="day" value="${day}"></label></div><div class="card" id="rows"></div><div id="more"></div></section>`,
      );
    $('#day').onchange = (e) => {
      day = e.target.value;
      historyPage();
    };
    $('#rows').insertAdjacentHTML(
      'beforeend',
      data.items.map((e) => row(e)).join('') || 'Belum ada kejadian tercatat untuk filter ini.',
    );
    cursor = data.cursor;
    render('#more', cursor ? btn('Muat lebih banyak', 'more') : '');
  } catch (e) {
    render('#page', safe(e.message) + ' · <a href="/riwayat">Kembali</a>');
  }
}
async function settings(action = 'status') {
  const a = await pushInfo(action);
  const permission = {default:'Belum diminta',granted:'Diizinkan',denied:'Ditolak',unsupported:'Tidak didukung'}[a.permission];
  render(
    '#page',
    `<section class="card stack"><a href="/perangkat">← Perangkat</a><h2>Notifikasi</h2><p>${a.reason} · Izin ${permission}<br>${a.delivery} · Telegram ${a.telegram ? 'aktif' : 'belum diatur'}</p><div class="flex">${btn('Aktifkan notifikasi', 'push:enable', 'primary', a.allowed ? '' : 'disabled') + btn('Kirim notifikasi uji', 'push:test', '', a.ready ? '' : 'disabled') + btn('Perbarui status', 'push:status')}</div><small>${a.install ? 'Di iPhone atau iPad, gunakan Safari → Bagikan → Tambahkan ke Layar Utama.' : ''} Penerimaan gateway belum membuktikan pesan terlihat.</small></section>`,
  );
}
function alertRows() {
  return d.alerts.map(x => `<a class="row" href="/riwayat/${x.incidentId}">${incidentState(x)} · ${causes(x.causes)} · ${clock(x.openedAt,true)} · Lihat detail</a>`).join('') || 'Tidak ada insiden baru';
}
function dialog(html, panel = false) {
  modal.className = panel ? 'panel' : '';
  modal.innerHTML = '<div class="stack">' + html + '</div>';
  modal.showModal();
}
document.addEventListener('click', async (e) => {
  const a = e.target.closest('a');
  if (a && a.origin === location.origin) {
    e.preventDefault();
    history.pushState({}, '', a.href);
    page();
    return;
  }
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const [k, v] = b.dataset.action.split(':');
  try {
    if (k === 'reveal') {
      const pass = $('[name=password]');
      pass.type = pass.type === 'text' ? 'password' : 'text';
      b.textContent = pass.type === 'text' ? 'Tutup' : 'Lihat';
    }
    if (k === 'logout') {
      guardClose();
      await req('/session', 'DELETE');
      location.replace('/masuk');
    }
    if (k === 'refresh') historyPage();
    if (k === 'retry') samples();
    if (k === 'range' && range !== +v) {
      range = +v;
      items = [];
      $('#chart').width = $('#chart').width;
      render('#point', '');
      selected = null;
      samples();
    }
    if (k === 'kind') {
      kind = v;
      historyPage();
    }
    if (k === 'more') historyPage(true);
    if (k === 'alerts')
      dialog(
        `<div class="between"><h2>Pemberitahuan</h2>${btn('Tutup', 'close')}</div><small>Simulasi · Belum dilihat</small><div id="alerts">${alertRows()}</div><a href="/perangkat?tab=notifikasi">Pengaturan notifikasi</a>`,
        true,
      );
    if (k === 'push') await settings(v);
    if (k === 'close') modal.close();
    if (k === 'ack') {
      await req('/incidents/' + v + '/ack', 'POST');
      historyPage();
    }
    if (k === 'sim') {
      await req('/sim/scenario', 'POST', { scenario: v });
      toast('Simulasi · ' + scenarios[v]);
    }
    if (k === 'cmd')
      dialog(
        `<h2>${label(v)}</h2><p>Simulasi · sim-01 · Meja praktikum</p><p>${v === 'BUZZER_TEST' ? 'Buzzer berbunyi maksimal 2 detik.' : v === 'RELAY_TEST' ? 'Relay aktif maksimal 1 detik.' : 'Keluaran uji terkunci hingga tindakan lokal. Buzzer alarm tetap aktif.'}</p><small>Hanya untuk simulasi meja tanpa gas dan tanpa beban.</small><div class="flex">${btn('Batal', 'close') + btn('Konfirmasi', 'confirm:' + v, 'primary')}</div>`,
      );
    if (k === 'confirm') {
      b.disabled = true;
      modal.close();
      await req(dev + '/commands', 'POST', { type: v, requestId: guardId() });
      toast('Diterima backend · menunggu perangkat');
    }
  } catch (err) {
    toast(err.message);
  }
});
window.onpopstate = page;
window.onresize = draw;
setInterval(update, 1000);
req('/session')
  .then((x) => {
    u = x;
    if (x.name) connect();
    else login();
  })
  .catch((e) => (root.textContent = e.message));
