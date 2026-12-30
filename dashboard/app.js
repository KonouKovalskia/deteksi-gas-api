import { valveOpenBlock } from './guard.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const RANGE_MS = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1j': 3_600_000,
  '6j': 21_600_000,
  '24j': 86_400_000,
};
const SAMPLE_WINDOW_MS = 15 * 60_000;
const CMD_LABELS = {
  mute: 'Matikan buzzer',
  unmute: 'Nyalakan buzzer',
  valve_close: 'Tutup katup',
  valve_open: 'Buka katup',
  buzzer_test: 'Tes buzzer',
  configure: 'Pengaturan sensor', ota:'Mulai OTA', calibrate: 'Kalibrasi sensor gas',
  wifi_setup: 'Mode atur Wi-Fi',
};
const TABS = ['monitor', 'riwayat', 'perangkat', 'info'];
const PALETTES = [
  { id: 'segar', name: 'Segar', particles: ['#8deab4', '#a9d4ff', '#7edcff'] },
  { id: 'senja', name: 'Senja', particles: ['#ffb454', '#ff8f9a', '#8f5bff'] },
  { id: 'samudra', name: 'Samudra', particles: ['#63e0ea', '#8fc9ff', '#2b6bff'] },
  { id: 'lavender', name: 'Lavender', particles: ['#c9a7ff', '#9fc0ff', '#ff86b8'] },
  { id: 'matcha', name: 'Matcha', particles: ['#c2e86b', '#7fe0c0', '#ffd98a'] },
  { id: 'neon', name: 'Neon', particles: ['#ff7ad9', '#7edbff', '#5b6cff'] },
  { id: 'karamel', name: 'Karamel', particles: ['#f2b56b', '#d6b8ff', '#ff9b7a'] },
  { id: 'es', name: 'Es', particles: ['#9fe8ff', '#b5d4ff', '#ffd98a'] },
];
const GHOST_TEXT = {
  never: 'TUNGGU',
  offline: 'PUTUS',
  warmup: 'PANAS',
  safe: 'AMAN',
  danger: 'BAHAYA',
  'danger-muted': 'BAHAYA',
};

let meta = null;
let session = null;
let state = null;
let samples = [];
let rangeSamples = null;
let lastSampleStamp = null;
let serverOffset = 0;
let lastReceivedLocal = null;
let eventSource = null;
let linkDown = false;
let recheckTimer = null;
let clockTimer = null;
let activeTab = 'monitor';
let historyView = 'events';
let historyFilter = 'all';
let historyTime = 'all';
let historySearch = '';
let incidentTime = 'all';
let allIncidents = null;
let allIncidentsLoading = null;
let chartMetric = 'gas';
let chartRange = '5m';
let chartGeom = null;
let actionBusy = false;
let pendingCommand = null;
let noticeAction = null;
let sheetKind = null;
let sheetPayload = null;
let lastFocused = null;
let soundEnabled = false;
let audioCtx = null;
let browserAlarmTimer = null;
let palette = 'segar';
let notifSeen = '';
let lastHeroKind = null;
let heroAnimTimer = null;
const reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
let heroParticles = [];
let heroParticleFrame = null;
let heroCanvasSize = { w: 0, h: 0, dpr: 1 };
let heroLastTs = 0;
let heroVisible = false;

const loginView = $('#login-view');
const appView = $('#app-view');
const loginForm = $('#login-form');
const usernameInput = $('#login-username');
const passwordInput = $('#login-password');
const loginError = $('#login-error');
const loginSubmit = $('#login-submit');
const loginDemo = $('#login-demo');
const chartSvg = $('#chart-svg');
const chartWrap = $('#chart-wrap');
const chartTooltip = $('#chart-tooltip');
const chartEmpty = $('#chart-empty');
const sheetBackdrop = $('#sheet-backdrop');
const sheetEl = $('#sheet');

/* ---------- Util ---------- */
const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const nowServer = () => Date.now() + serverOffset;
const wibDay = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const wibDateTime = (iso) => new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');

const fmtTime = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const fmtShort = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const fmtDay = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit' });
const fmtMonth = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', month: 'short' });
const fmtDateLong = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric',
});

function timeParts(iso, fmt) {
  const out = {};
  for (const part of fmt.formatToParts(new Date(iso))) out[part.type] = part.value;
  return out;
}
function formatTime(iso) {
  const p = timeParts(iso, fmtTime);
  return `${p.hour}:${p.minute}:${p.second}`;
}
function formatTimeShort(iso) {
  const p = timeParts(iso, fmtShort);
  return `${p.hour}:${p.minute}`;
}
function formatDayNum(iso) {
  return timeParts(iso, fmtDay).day || '—';
}
function formatMonthShort(iso) {
  return (timeParts(iso, fmtMonth).month || '').replace('.', '').toUpperCase() || '—';
}
function formatDateTime(iso) {
  const d = timeParts(iso, fmtDateLong);
  return `${d.day} ${d.month} ${d.year} · ${formatTime(iso)} WIB`;
}
function ageText(ms) {
  if (ms == null) return 'belum ada data';
  if (ms < 1500) return 'baru saja';
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} dtk lalu`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} mnt lalu`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} jam lalu`;
  return `${Math.floor(ms / 86_400_000)} hari lalu`;
}
function formatUptime(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3_600);
  const m = Math.floor((s % 3_600) / 60);
  const sec = s % 60;
  if (d) return `${d} hari ${h} jam`;
  if (h) return `${h} jam ${m} mnt`;
  if (m) return `${m} mnt ${sec} dtk`;
  return `${sec} dtk`;
}
function formatDurationMs(ms) {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  if (s < 60) return `${s} dtk`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} mnt ${s % 60} dtk`;
  return `${Math.floor(m / 60)} jam ${m % 60} mnt`;
}
function setIcon(target, iconId) {
  const el = typeof target === 'string' ? $(target) : target;
  const use = el && (el.tagName && el.tagName.toLowerCase() === 'use' ? el : el.querySelector('use'));
  if (use) use.setAttribute('href', `#${iconId}`);
}
function setTag(el, text, tone = '') {
  el.className = `tag${tone ? ` tag-${tone}` : ''}`;
  el.textContent = text;
}

function toast(message, type = 'info', duration = 0) {
  const region = $('#toast-region');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  region.append(el);
  while (region.children.length > 3) region.firstElementChild.remove();
  const ms = duration || (type === 'error' ? 5200 : type === 'info' ? 4600 : 3600);
  setTimeout(() => el.remove(), ms);
}

/* ---------- Tema, palet & suara ---------- */
function currentTheme() {
  return document.documentElement.classList.contains('theme-day') ? 'day' : 'night';
}
function applyTheme(mode) {
  const day = mode === 'day';
  document.documentElement.classList.toggle('theme-day', day);
  document.documentElement.style.colorScheme = day ? 'light' : 'dark';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', day ? '#eef2f1' : '#141719');
  try {
    localStorage.setItem('lpg.theme', day ? 'day' : 'night');
  } catch {
    // abaikan
  }
  $$('[data-theme-toggle]').forEach((btn) => setIcon(btn, day ? 'i-moon' : 'i-sun'));
  $$('[data-set-theme]').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.setTheme === mode));
}

function applyPalette(name, persist = true) {
  const valid = PALETTES.some((p) => p.id === name) ? name : 'segar';
  palette = valid;
  document.documentElement.dataset.palette = valid;
  if (persist) {
    try {
      localStorage.setItem('lpg.palette', valid);
    } catch {
      // abaikan
    }
  }
  $$('[data-set-palette]').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.setPalette === valid));
  if (heroVisible && reduceMotion.matches) drawHeroParticles(performance.now());
}

/* ---------- Animasi partikel hero ---------- */
function paletteParticles() {
  const found = PALETTES.find((p) => p.id === palette) || PALETTES[0];
  return found.particles;
}

function hexToRgba(hex, alpha) {
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function resizeHeroCanvas() {
  const hero = $('#hero');
  const canvas = $('#hero-canvas');
  if (!hero || !canvas) return;
  const rect = hero.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  heroCanvasSize = { w, h, dpr };
  const target = Math.min(46, Math.max(18, Math.round((w * h) / 15000)));
  while (heroParticles.length < target) {
    heroParticles.push({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.24,
      vy: (Math.random() - 0.5) * 0.24,
      r: 1 + Math.random() * 2.1,
      ci: heroParticles.length % 3,
      phase: Math.random() * Math.PI * 2,
      depth: 0.5 + Math.random() * 0.8,
    });
  }
  if (heroParticles.length > target) heroParticles.length = target;
  for (const p of heroParticles) {
    p.x = Math.min(Math.max(4, p.x), w - 4);
    p.y = Math.min(Math.max(4, p.y), h - 4);
  }
}

function drawHeroParticles(ts) {
  heroParticleFrame = null;
  const canvas = $('#hero-canvas');
  if (!canvas || !heroVisible) return;
  if (!heroCanvasSize.w || !heroCanvasSize.h) resizeHeroCanvas();
  const { w, h, dpr } = heroCanvasSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const t = ts || performance.now();
  const dt = Math.min(42, Math.max(8, t - (heroLastTs || t - 16)));
  const kind = state ? statusKind() : 'never';
  const danger = kind === 'danger';
  const muted = kind === 'danger-muted';
  const warmup = kind === 'warmup';
  const offline = kind === 'offline' || kind === 'never';
  const speed = offline ? 0.3 : danger ? 2.2 : muted ? 0.45 : warmup ? 0.85 : 0.62;
  const baseColors = paletteParticles();
  const colors = danger
    ? ['#ff8f87', '#ffcb52', '#ff6a3d']
    : muted
      ? ['#ffcb52', '#ffb07a', '#ff8f87']
      : baseColors;
  const step = dt / 16;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  for (const p of heroParticles) {
    p.phase += dt * 0.0013 * (danger ? 2.2 : 1);
    if (danger) {
      p.x += Math.cos(p.phase * 1.7 + p.ci) * 0.5 * speed * step;
      p.y -= (0.6 + p.depth * 0.8) * speed * step;
      if (p.y < -10) {
        p.y = h + 10;
        p.x = Math.random() * w;
      }
    } else if (muted) {
      p.x += Math.sin(p.phase + p.ci) * 0.18 * step;
      p.y -= 0.22 * speed * step;
      if (p.y < -10) {
        p.y = h + 10;
        p.x = Math.random() * w;
      }
    } else if (warmup) {
      p.x += Math.sin(p.phase * 0.9 + p.ci) * 0.4 * speed * step;
      p.y -= 0.38 * speed * step;
      if (p.y < -10) {
        p.y = h + 10;
        p.x = Math.random() * w;
      }
    } else {
      p.x += (p.vx + Math.sin(p.phase * 0.6) * 0.14) * speed * 1.8 * step;
      p.y += (p.vy + Math.cos(p.phase * 0.5) * 0.12) * speed * 1.8 * step;
      if (p.x < -12) p.x = w + 12;
      else if (p.x > w + 12) p.x = -12;
      if (p.y < -12) p.y = h + 12;
      else if (p.y > h + 12) p.y = -12;
    }
  }

  const maxDist = w < 520 ? 84 : 116;
  ctx.lineWidth = 1;
  for (let i = 0; i < heroParticles.length; i += 1) {
    const a = heroParticles[i];
    for (let j = i + 1; j < heroParticles.length; j += 1) {
      const b = heroParticles[j];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < maxDist * maxDist) {
        const alpha = (1 - Math.sqrt(d2) / maxDist) * (danger ? 0.34 : 0.2);
        ctx.strokeStyle = hexToRgba(colors[a.ci % colors.length], alpha);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  }

  for (const p of heroParticles) {
    const color = colors[p.ci % colors.length];
    const pulse = 0.72 + Math.sin(p.phase * 2) * 0.28;
    const alpha = offline ? 0.22 : danger ? 0.9 : 0.68;
    ctx.fillStyle = hexToRgba(color, alpha * pulse * 0.2);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * 3.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = hexToRgba(color, alpha * pulse);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }

  heroLastTs = t;
  if (!reduceMotion.matches) heroParticleFrame = requestAnimationFrame(drawHeroParticles);
}

function startHeroParticles() {
  const canvas = $('#hero-canvas');
  if (!canvas) return;
  heroVisible = true;
  resizeHeroCanvas();
  if (heroParticleFrame) cancelAnimationFrame(heroParticleFrame);
  heroParticleFrame = null;
  heroLastTs = 0;
  if (reduceMotion.matches) {
    drawHeroParticles(performance.now());
    return;
  }
  heroParticleFrame = requestAnimationFrame(drawHeroParticles);
}

function stopHeroParticles() {
  heroVisible = false;
  if (heroParticleFrame) cancelAnimationFrame(heroParticleFrame);
  heroParticleFrame = null;
}

function burstHeroParticles() {
  if (!heroCanvasSize.w) return;
  for (const p of heroParticles) {
    p.x = Math.random() * heroCanvasSize.w;
    p.y = heroCanvasSize.h + Math.random() * 70;
  }
}

function ensureAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx) audioCtx = new AC();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playPattern(durationMs, { on = 80, off = 80, freq = 2200, peak = 0.07 } = {}) {
  const ctx = ensureAudio();
  if (!ctx) return;
  const start = ctx.currentTime + 0.03;
  const period = (on + off) / 1000;
  const cycles = Math.max(1, Math.floor(durationMs / ((on + off))));
  for (let i = 0; i < cycles; i += 1) {
    const t = start + i * period;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.008);
    gain.gain.setValueAtTime(peak, t + on / 1000 - 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + on / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + on / 1000 + 0.012);
  }
}

function playAlarmPattern(apiActive) {
  if (apiActive) {
    playPattern(1000, { on: 650, off: 350, freq: 3200, peak: 0.06 });
  } else {
    playPattern(870, { on: 80, off: 80, freq: 2200, peak: 0.07 });
  }
}

function updateBrowserAlarm() {
  const t = state?.telemetry;
  const active = Boolean(soundEnabled && session && t && state.device?.online && t.bahaya && !t.buzzerMuted);
  if (active && !browserAlarmTimer) {
    playAlarmPattern(Boolean(t.adaApi));
    browserAlarmTimer = setInterval(() => {
      const cur = state?.telemetry;
      const still = Boolean(soundEnabled && cur && state.device?.online && cur.bahaya && !cur.buzzerMuted);
      if (!still) {
        clearInterval(browserAlarmTimer);
        browserAlarmTimer = null;
        return;
      }
      playAlarmPattern(Boolean(cur.adaApi));
    }, 1000);
  } else if (!active && browserAlarmTimer) {
    clearInterval(browserAlarmTimer);
    browserAlarmTimer = null;
  }
}

function setSound(on, playTest = false) {
  soundEnabled = Boolean(on);
  try {
    localStorage.setItem('lpg.sound', soundEnabled ? '1' : '0');
  } catch {
    // abaikan
  }
  const infoSwitch = $('#sound-toggle-info');
  if (infoSwitch) infoSwitch.setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
  if (soundEnabled && playTest) playPattern(630, { on: 80, off: 80, freq: 2200 });
  updateBrowserAlarm();
}

/* ---------- Notifikasi ---------- */
function latestEventKey() {
  const ev = state?.events?.[0];
  return ev ? `${ev.id}|${ev.at}` : '';
}

function renderNotifBadge() {
  const unread = Boolean(latestEventKey() && latestEventKey() !== notifSeen);
  $$('.notif-dot').forEach((dot) => {
    dot.hidden = !unread;
  });
  $$('[data-notif-toggle]').forEach((btn) => {
    btn.title = unread ? 'Notifikasi (ada update baru)' : 'Notifikasi';
  });
}

function openNotifications() {
  const key = latestEventKey();
  if (key && key !== notifSeen) {
    notifSeen = key;
    try {
      localStorage.setItem('lpg.notifSeen', key);
    } catch {
      // abaikan
    }
  }
  renderNotifBadge();
  openSheet('notifications');
}

async function shareStatus() {
  const t = state?.telemetry;
  const kind = statusKind();
  const location = state?.device?.location || 'Rumah Idaman';
  const statusLabel =
    kind === 'safe' ? 'AMAN' :
    kind === 'danger' || kind === 'danger-muted' ? 'BAHAYA' :
    kind === 'warmup' ? 'PEMANASAN' : 'TERPUTUS';
  let detail = '';
  if (kind === 'danger' || kind === 'danger-muted') {
    detail = `${causePhrase(t)}${t.buzzerMuted ? ' (buzzer dimatikan)' : ' (buzzer berbunyi)'}`;
  } else if (kind === 'safe') {
    detail = t.valveManual ? 'Perintah tutup aktif' : 'Tidak ada gas atau api, sistem siap';
  } else if (kind === 'warmup') {
    detail = `Sensor gas pemanasan, sisa ${Math.max(0, t.warmupLeft || 0)} detik`;
  } else {
    detail = 'Perangkat tidak mengirim data';
  }
  const text = `LPG Guard · ${location}\nStatus: ${statusLabel} — ${detail}\n${formatDateTime(state?.time || new Date().toISOString())}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Status LPG Guard', text });
      return;
    }
  } catch {
    // fallback ke salin
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Status disalin ke clipboard.', 'success');
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    try {
      document.execCommand('copy');
      toast('Status disalin ke clipboard.', 'success');
    } catch {
      toast('Tidak dapat membagikan status di browser ini.', 'error');
    }
    area.remove();
  }
}

/* ---------- Notifikasi HP (Web Push) ---------- */
let pushUiBusy = false;

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

async function registerGuardWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise(resolve => setTimeout(() => resolve(null), 10000)),
    ]);
  } catch {
    return null;
  }
}

function bufferToBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function isIOSDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandaloneMode() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function subscriptionMatchesKey(sub, publicKey) {
  try {
    const raw = sub?.options?.applicationServerKey;
    if (!raw) return true;
    return bufferToBase64Url(raw) === publicKey;
  } catch {
    return true;
  }
}

let pushCheck = 0;
function pushStep(id, label, ok) {
  const el = $('#push-' + id);
  el.textContent = label;
  el.dataset.ok = String(Boolean(ok));
}

async function readSubscription() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}

// Synchronize only subscriptions already granted by this browser. A user action
// is required to enable a phone or replace a subscription after a key change.
async function refreshPushUI() {
  if (!session || pushUiBusy) return;
  const check = ++pushCheck;
  const ios = isIOSDevice();
  const install = ios && !isStandaloneMode();
  const supported = pushSupported() && window.isSecureContext;
  const permission = supported ? Notification.permission : 'unsupported';
  let info = null, sub = null, synced = false, syncError = false;
  try {
    info = await api('/api/push/key');
    if (supported && !install) sub = await readSubscription();
    if (check !== pushCheck || !session || pushUiBusy) return;
    if (sub && info?.enabled && permission === 'granted' && subscriptionMatchesKey(sub,info.publicKey)) {
      const ack = await api('/api/push/subscribe', {method:'POST',body:{subscription:sub.toJSON()}});
      synced = Boolean(ack.ok);
      info.mine = ack.mine;
      info.persistence = ack.persistence || info.persistence;
    }
  } catch {
    syncError = true;
  }
  if (check !== pushCheck || !session || pushUiBusy) return;
  let text = 'Belum aktif', tone = 'amber', note = '', canEnable = false;
  if (!window.isSecureContext) {
    text = 'Butuh HTTPS';
    note = 'Buka alamat HTTPS LPG Guard agar browser dapat menerima notifikasi.';
  } else if (install) {
    text = 'Buka dari ikon';
    note = 'Sudah dipasang? Tutup tab Safari dan buka ikon LPG Guard di Layar Utama. Jika belum, di Safari pilih Bagikan → Tambah ke Layar Utama. Perlu iOS atau iPadOS 16.4 ke atas.';
  } else if (!supported) {
    text = 'Tidak didukung';
    note = 'Gunakan Chrome di Android atau aplikasi web di Layar Utama iPhone. Hindari browser bawaan aplikasi chat.';
  } else if (permission === 'denied') {
    text = 'Izin diblokir'; tone = 'coral';
    note = ios ? 'Buka Pengaturan → Notifikasi → LPG Guard, lalu izinkan pemberitahuan. Buka kembali aplikasi.'
      : 'Izinkan notifikasi untuk situs ini dari pengaturan situs Chrome. Periksa juga izin notifikasi Chrome di pengaturan perangkat.';
  } else if (!info?.enabled) {
    text = 'Server belum siap';
    note = 'Status server belum terbaca. Periksa koneksi lalu tekan Periksa lagi.';
  } else if (synced) {
    text = 'Terdaftar'; tone = 'mint';
    note = 'Langganan browser ini terkonfirmasi. Kirim uji untuk memastikan notifikasi muncul di layar. Jika tidak muncul, periksa izin sistem dan mode Fokus atau Jangan Ganggu.';
  } else {
    canEnable = true;
    text = syncError || sub ? 'Perlu disambungkan' : 'Belum aktif';
    note = 'Tekan Aktifkan di HP ini, lalu pilih Izinkan. Lakukan sekali di setiap perangkat yang perlu menerima alarm.';
  }
  if (synced && info.persistence !== 'postgres' && !state?.demo) {
    note += ' Penyimpanan server belum persisten. Buka aplikasi lagi setelah server dimulai ulang.';
    tone = 'amber';
  }
  const known = Number.isInteger(info?.mine) ? info.mine : '–';
  setTag($('#push-badge'),text,tone);
  $('#push-note').textContent = note;
  pushStep('browser', install ? 'Pasang aplikasi' : supported ? 'Browser siap' : 'Cek browser',supported && !install);
  pushStep('permission',permission === 'granted' ? 'Izin diberikan' : permission === 'denied' ? 'Izin ditolak' : 'Butuh izin',permission === 'granted');
  pushStep('sync',synced ? 'Tersambung' : 'Belum sinkron',synced);
  $('#push-count').textContent = 'Langganan akun: ' + known;
  $('#push-enable-btn').disabled = !canEnable;
  $('#push-test-btn').disabled = !synced || !info?.deviceTest;
  $('#push-disable-btn').disabled = !sub;
}

async function syncPushSubscription() {
  if (pushSupported() && Notification.permission === 'granted') await refreshPushUI();
}

async function pushAction(action) {
  if (pushUiBusy) return;
  pushUiBusy = true;
  pushCheck++;
  $$('#push-card button').forEach(btn => { btn.disabled = true; });
  const result = $('#push-result');
  result.textContent = 'Memeriksa perangkat…';
  try {
    result.textContent = await action();
  } catch (err) {
    result.textContent = err.message || 'Gagal. Periksa koneksi lalu coba lagi.';
  } finally {
    pushUiBusy = false;
    $('#push-check-btn').disabled = false;
    await refreshPushUI();
  }
}

function enablePush() {
  return pushAction(async () => {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Izin belum diberikan.');
    const [reg,info] = await Promise.all([registerGuardWorker(),api('/api/push/key')]);
    if (!reg || !info.enabled) throw new Error('Layanan belum siap. Muat ulang aplikasi.');
    let sub = await reg.pushManager.getSubscription();
    if (sub && !subscriptionMatchesKey(sub,info.publicKey)) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({
      userVisibleOnly:true, applicationServerKey:urlBase64ToUint8Array(info.publicKey)
    });
    await api('/api/push/subscribe',{method:'POST',body:{subscription:sub.toJSON()}});
    return 'Terdaftar. Coba tombol Kirim uji ke sini.';
  });
}

function disablePush() {
  return pushAction(async () => {
    const sub = await readSubscription();
    if (sub) {
      await api('/api/push/unsubscribe',{method:'POST',body:{endpoint:sub.endpoint}});
      await sub.unsubscribe();
    }
    return 'Notifikasi dimatikan di perangkat ini.';
  });
}

function testPush() {
  return pushAction(async () => {
    const sub = await readSubscription();
    if (!sub) throw new Error('Aktifkan notifikasi di perangkat ini dahulu.');
    await api('/api/push/test',{method:'POST',body:{endpoint:sub.endpoint}});
    return 'Layanan push menerima uji. Pastikan pesan [UJI] muncul di perangkat ini.';
  });
}

$('#push-check-btn').addEventListener('click', () => {
  $('#push-result').textContent = '';
  refreshPushUI();
});
window.addEventListener('focus', () => {
  if (session && activeTab === 'info') refreshPushUI();
});

/* ---------- API ---------- */
async function api(path, options = {}) {
  const init = { method: options.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (options.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    const err = new Error('Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.');
    err.network = true;
    throw err;
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Permintaan gagal (${res.status}).`);
    err.status = res.status;
    if (res.status === 401 && session) handleSessionLost();
    throw err;
  }
  return data;
}

/* ---------- Login & sesi ---------- */
const DEFAULT_SUBMIT_HTML = '<span>Masuk ke panel</span><svg><use href="#i-arrow-right"/></svg>';

function syncLoginRole(username) {
  const value = String(username || '').trim().toLowerCase();
  $$('[data-login-role]').forEach((btn) => {
    const on = btn.dataset.loginRole === (['fijar', 'faiz', 'abdul'].includes(value) ? 'operator' : value);
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function setPasswordVisible(visible) {
  passwordInput.type = visible ? 'text' : 'password';
  const btn = $('#toggle-password');
  if (!btn) return;
  btn.setAttribute('aria-pressed', visible ? 'true' : 'false');
  btn.setAttribute('aria-label', visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
  btn.title = visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi';
  setIcon(btn, visible ? 'i-eye-off' : 'i-eye');
}

function showLoginError(message) {
  loginError.textContent = message;
  loginError.hidden = false;
  const card = $('.login-card');
  if (card) {
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
    setTimeout(() => card.classList.remove('shake'), 430);
  }
}
function clearLoginError() {
  loginError.hidden = true;
  loginError.textContent = '';
}
function handleSessionLost() {
  showLogin();
  toast('Sesi berakhir. Silakan masuk kembali.', 'info');
}
function clearTeamSecret() {
  $('#team-secret').textContent = '';
  $('#team-result').hidden = true;
}
$('#team-dismiss').addEventListener('click', clearTeamSecret);
const issueButtons = $$('[data-issue]');
issueButtons.forEach(button => button.addEventListener('click', async () => {
  const name = button.dataset.issue;
  if (session?.name !== 'operator' || !confirm('Buat sandi baru untuk ' + name + '? Sandi dan sesi lamanya akan dinonaktifkan.')) return;
  const owner = session;
  clearTeamSecret();
  issueButtons.forEach(b => b.disabled = true);
  try {
    const result = await api('/api/team/issue', {method:'POST', body:{name}});
    if (session !== owner || activeTab !== 'info') return;
    $('#team-secret').textContent = result.name + ' · ' + result.secret;
    $('#team-result').hidden = false;
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    issueButtons.forEach(b => b.disabled = false);
  }
}));

function showLogin() {
  clearTeamSecret();
  session = null;
  state = null;
  allIncidents = null;
  allIncidentsLoading = null;
  samples = [];
  lastSampleStamp = null;
  linkDown = false;
  pendingCommand = null;
  actionBusy = false;
  lastHeroKind = null;
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  if (recheckTimer) {
    clearTimeout(recheckTimer);
    recheckTimer = null;
  }
  if (clockTimer) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
  if (browserAlarmTimer) {
    clearInterval(browserAlarmTimer);
    browserAlarmTimer = null;
  }
  stopHeroParticles();
  closeSheet();
  appView.hidden = true;
  loginView.hidden = false;
  loginDemo.hidden = !meta?.demo;
  $('#login-coldstart').hidden = Boolean(meta?.demo);
  $('#login-error').hidden = true;
  passwordInput.value = '';
  if (!usernameInput.value.trim()) usernameInput.value = 'operator';
  setPasswordVisible(false);
  syncLoginRole(usernameInput.value);
  const caps = $('#caps-hint');
  if (caps) caps.hidden = true;
  loginSubmit.disabled = false;
  loginSubmit.classList.remove('is-loading');
  loginSubmit.innerHTML = DEFAULT_SUBMIT_HTML;
}

async function enterApp() {
  loginView.hidden = true;
  appView.hidden = false;
  const initial = (session?.name || 'U').slice(0, 1).toUpperCase();
  $('#rail-avatar').textContent = initial;
  try {
    applyState(await api('/api/state'));
  } catch (err) {
    if (err.status === 401) return;
    toast(err.message, 'error');
  }
  await fetchSamples();
  openStream();
  syncPushSubscription();
  switchTab('monitor');
  renderAll();
  requestAnimationFrame(() => {
    positionDockGlider(true);
    startHeroParticles();
  });
  if (!clockTimer) clockTimer = setInterval(() => {
    if (!state) return;
    updateAges();
    if (!state.device?.online) {
      renderNotice();
      renderHero();
    } else if (valveBlock(true) && state.telemetry?.valveTutup && !$('#valve-btn').disabled) {
      renderAll();
    }
  }, 1000);
}

function scheduleRecheck() {
  if (recheckTimer) return;
  recheckTimer = setTimeout(async () => {
    recheckTimer = null;
    if (!session) return;
    try {
      const info = await api('/api/session');
      if (!info.user) {
        handleSessionLost();
        return;
      }
      if (linkDown) {
        if (!eventSource || eventSource.readyState === EventSource.CLOSED) {
          openStream();
          try {
            applyState(await api('/api/state'));
            await fetchSamples();
          } catch {
            // coba lagi nanti
          }
        }
        scheduleRecheck();
      }
    } catch {
      scheduleRecheck();
    }
  }, 2500);
}

function openStream() {
  if (eventSource) eventSource.close();
  linkDown = false;
  eventSource = new EventSource('/api/stream');
  eventSource.addEventListener('state', (event) => {
    try {
      linkDown = false;
      applyState(JSON.parse(event.data));
    } catch {
      // abaikan frame rusak
    }
  });
  eventSource.onopen = () => {
    linkDown = false;
    renderConnection();
  };
  eventSource.onerror = () => {
    if (!session) return;
    linkDown = true;
    renderConnection();
    scheduleRecheck();
  };
}

/* ---------- State ---------- */
function makeSample(tm) {
  return {
    t: Date.parse(tm.receivedAt),
    at: tm.receivedAt,
    gas: tm.gas,
    api: tm.api,
    gasDelta: tm.gasDelta,
    gasBaseline: tm.gasBaseline,
    gasMargin: tm.gasMargin,
    gasEnabled: tm.gasEnabled,
    flameEnabled: tm.flameEnabled,
    flameThreshold: tm.flameThreshold,
    warmup: tm.warmup,
    bahaya: tm.bahaya,
  };
}

function applyState(snap) {
  state = snap;
  serverOffset = Date.parse(snap.time) - Date.now();
  lastReceivedLocal = snap.device.ageMs != null ? Date.now() - snap.device.ageMs : null;

  const tm = snap.telemetry;
  if (tm && tm.receivedAt && tm.receivedAt !== lastSampleStamp) {
    if (tm.gasEnabled || tm.flameEnabled) {
      const point = makeSample(tm);
      if (!samples.length || samples[samples.length - 1].t < point.t) {
        samples.push(point);
        const cutoff = nowServer() - SAMPLE_WINDOW_MS - 5000;
        while (samples.length > 1 && (samples[0].t < cutoff || samples.length > 1000)) samples.shift();
        if (rangeSamples) {
          if (!rangeSamples.length || rangeSamples[rangeSamples.length - 1].t < point.t) {
            rangeSamples.push(point);
            const longCutoff = nowServer() - RANGE_MS[chartRange] - 5000;
            while (rangeSamples.length > 600 || (rangeSamples.length > 1 && rangeSamples[0].t < longCutoff)) rangeSamples.shift();
          }
        }
      }
    }
    lastSampleStamp = tm.receivedAt;
  }

  checkCommandToast(snap);
  updateBrowserAlarm();
  renderAll();
}

function checkCommandToast(snap) {
  if (!pendingCommand) return;
  const pending = snap.command?.pending;
  const last = snap.command?.last;
  if (pending && pending.id === pendingCommand.id) return;
  if (last && last.id === pendingCommand.id) {
    const { label, cmd } = pendingCommand;
    pendingCommand = null;
    if (last.ok) {
      if (cmd === 'valve_open' || cmd === 'valve_close') {
        toast(`${snap.source} menerima perintah ${cmd === 'valve_open' ? 'buka' : 'tutup'}. Posisi katup tidak diukur.`, 'info');
      } else toast(`${label} berhasil.`, 'success');
      if (cmd === 'wifi_setup') {
        setTimeout(() => {
          toast('Sambungkan HP ke Wi-Fi LPG-Guard-Setup (sandi hotspot dari Serial Monitor, kirim ?) — halaman setup biasanya terbuka otomatis di http://lpg.guard.', 'info', 9000);
        }, 1200);
      }
    } else if (last.timeout) {
      toast(`${label} gagal: perangkat tidak merespons.`, 'error');
    } else {
      toast(last.reason || `${label} ditolak perangkat.`, 'error');
    }
    return;
  }
  if (!pending && Date.now() - pendingCommand.sentAt > 12_000) {
    const { label } = pendingCommand;
    pendingCommand = null;
    toast(`${label} gagal: perangkat tidak merespons.`, 'error');
  }
}

async function fetchSamples() {
  try {
    const data = await api('/api/samples?range=15m');
    samples = (data.samples || []).map((p) => ({ ...p, t: Date.parse(p.at) }));
    const tm = state?.telemetry;
    if (tm && tm.receivedAt && (tm.gasEnabled || tm.flameEnabled)) {
      const t = Date.parse(tm.receivedAt);
      if (!samples.length || samples[samples.length - 1].t < t) samples.push(makeSample(tm));
    }
    lastSampleStamp = tm?.receivedAt || null;
    if (activeTab === 'monitor') renderChart();
    if (RANGE_MS[chartRange] > SAMPLE_WINDOW_MS) loadRangeSamples();
  } catch {
    // grafik akan terisi dari SSE
  }
}

async function loadRangeSamples() {
  const rangeMs = RANGE_MS[chartRange];
  if (rangeMs <= SAMPLE_WINDOW_MS) {
    rangeSamples = null;
    renderChart();
    return;
  }
  try {
    const data = await api(`/api/samples?range=${chartRange}`);
    let list = (data.samples || []).map((p) => ({ ...p, t: Date.parse(p.at) }));
    const tm = state?.telemetry;
    if (tm && tm.receivedAt && (tm.gasEnabled || tm.flameEnabled)) {
      const point = makeSample(tm);
      if (!list.length || list[list.length - 1].t < point.t) list.push(point);
    }
    const cutoff = nowServer() - rangeMs - 5000;
    list = list.filter((p) => p.t >= cutoff);
    rangeSamples = list.slice(-600);
    if (activeTab === 'monitor') renderChart();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ---------- Status turunan ---------- */
function statusKind() {
  const t = state?.telemetry;
  if (!t) return 'never';
  if (!state.device?.online) return 'offline';
  if(t.pendingAlarm)return 'danger';
  if (t.bahaya) return t.buzzerMuted ? 'danger-muted' : 'danger';
  if (t.warmup) return 'warmup';
  return 'safe';
}

function wifiSetupActive() {
  const last = state?.command?.last;
  if (!last || last.cmd !== 'wifi_setup' || !last.ok) return false;
  const elapsed = Date.parse(state.time) - Date.parse(last.at);
  return elapsed >= 0 && elapsed < 15 * 60_000;
}

function telemetryCauses(t) {
  if (!t) return [];
  const live = [];
  if (t.adaGas) live.push('gas');
  if (t.adaApi) live.push('api');
  if (live.length) return live;
  if (t.pendingAlarm) {
    const latched = [];
    if (t.pendingAlarm & 1) latched.push('gas');
    if (t.pendingAlarm & 2) latched.push('api');
    return latched;
  }
  return [];
}

function causePhrase(t) {
  const causes = telemetryCauses(t);
  if (causes.length === 2) return 'Gas dan api terdeteksi';
  if (causes.includes('api')) return 'Api terdeteksi';
  if (causes.includes('gas')) return 'Gas terdeteksi';
  return 'Alarm tersimpan';
}

function causeShort(t) {
  const causes = telemetryCauses(t);
  if (causes.length === 2) return 'gas dan api';
  return causes[0] || 'alarm';
}

function isOperator() {
  return session?.role === 'operator';
}

/* ---------- Render: koneksi ---------- */
function renderConnection() {
  const pill = $('#conn-pill');
  const text = $('#conn-text');
  let cls = 'status-pill';
  let label = 'Menunggu perangkat';
  if (linkDown) {
    cls += ' is-offline';
    label = 'Menyambung ulang…';
  } else if (state?.device?.online) {
    cls += ' is-online';
    label = state.demo ? 'Simulasi online' : 'Perangkat online';
  } else if (state?.telemetry) {
    cls += ' is-offline';
    label = 'Perangkat terputus';
  }
  pill.className = cls;
  text.textContent = label;
}

/* ---------- Render: hero ---------- */
function renderHero() {
  const hero = $('#hero');
  const kind = statusKind();
  const kindChanged = lastHeroKind !== kind;
  hero.dataset.state = kind;

  const t = state.telemetry;
  const online = !!state.device?.online;
  const role = session?.role;
  const pending = state.command?.pending;
  const busy = actionBusy || !!pending;
  const location = state.device.location || meta?.location || 'Rumah Idaman';
  $('#hero-location').textContent = location;

  const eyebrowMap = {
    danger: t?.bahaya ? 'Bahaya terdeteksi' : 'Menunggu konfirmasi',
    'danger-muted': 'Bahaya terdeteksi',
    warmup: 'Sensor sedang pemanasan',
    safe: 'Status saat ini',
    offline: 'Koneksi terputus',
    never: 'Status saat ini',
  };
  $('#hero-eyebrow').textContent = eyebrowMap[kind] || 'Status saat ini';

  let title = 'Menunggu';
  let desc = 'Menghubungkan ke panel…';
  let pillIcon = 'i-clock';
  let pillText = 'Menunggu data perangkat';
  let action = null;

  if (kind === 'never') {
    title = 'Menunggu';
    desc = 'Belum ada data dari perangkat. Jika ESP32 baru dinyalakan, atur Wi-Fi lewat hotspot LPG-Guard-Setup (sandi dari Serial Monitor dengan kirim ?).';
    pillIcon = 'i-wifi';
    pillText = 'Menunggu perangkat terhubung';
  } else if (kind === 'offline') {
    title = 'Terputus';
    const age = lastReceivedLocal != null ? Date.now() - lastReceivedLocal : 0;
    if (t.bahaya) {
      desc = `Data terakhir ${ageText(age)}. Sebelum terputus, terdeteksi ${causeShort(t)}. Jauhi area sampai perangkat terhubung kembali.`;
      pillIcon = 'i-alert';
      pillText = `Terakhir: ${causeShort(t)} terdeteksi`;
    } else if (wifiSetupActive()) {
      desc = 'ESP32 sedang berada di mode atur Wi-Fi. Sambungkan HP ke hotspot LPG-Guard-Setup memakai sandi dari Serial Monitor (kirim ?); halaman setup terbuka otomatis di lpg.guard.';
      pillIcon = 'i-wifi';
      pillText = 'Mode atur Wi-Fi aktif';
    } else {
      desc = `Data terakhir ${ageText(age)}. Kondisi gas dan api saat ini belum diketahui karena perangkat tidak mengirim data.`;
      pillIcon = 'i-wifi-off';
      pillText = 'Perangkat tidak mengirim data';
    }
  } else if (kind === 'danger' || kind === 'danger-muted') {
    title = t.bahaya ? 'Bahaya' : 'Alarm tersimpan';
    const phrase = causePhrase(t);
    if (t.buzzerMuted) {
      desc = `${phrase}. Suara dimatikan, tetapi bahaya masih aktif.`;
      pillIcon = 'i-bell-off';
      pillText = role === 'operator' ? 'Buzzer dibisukan · bahaya masih aktif' : 'Buzzer dibisukan · khusus operator';
      if (role === 'operator') {
        action = !busy
          ? { label: 'Nyalakan Buzzer', cmd: 'unmute', icon: 'i-bell', cls: 'btn-glass' }
          : null;
      }
    } else {
      desc=t.bahaya?`${phrase}! Buzzer berbunyi. Periksa perintah relay di bawah.`:'Sensor tidak lagi memicu alarm. Periksa lokasi dan akui insiden untuk mematikan buzzer.';
      pillIcon = 'i-bell';
      pillText = role === 'operator' ? 'Buzzer berbunyi · tekan Matikan Buzzer' : 'Buzzer berbunyi · khusus operator';
      if (role === 'operator') {
        action = !busy
          ? { label: 'Matikan Buzzer', cmd: 'mute', icon: 'i-bell-off', cls: 'btn-accent' }
          : null;
      }
    }
  } else if (kind === 'warmup') {
    const left = Math.max(1, t.warmupLeft || 0);
    title = 'Pemanasan';
    desc = `Sensor gas sedang pemanasan di udara bersih. Sekitar ${left} detik lagi.${t.flameEnabled ? ' Sensor api tetap dipantau.' : ''}`;
    pillIcon = 'i-clock';
    pillText = `Pemanasan sensor gas · ${left} dtk`;
  } else {
    const checkFlame = !state.demo && t.flameEnabled && t.api === 4095;
    title = checkFlame ? 'Siaga' : 'Aman';
    desc = '';
    pillIcon = checkFlame ? 'i-info' : 'i-check';
    pillText = checkFlame ? 'Periksa sensor api' : t.valveManual ? 'Perintah tutup aktif' : 'Tidak ada alarm aktif';
  }

  const heading = $('#hero-title');
  if (heading.textContent !== title) heading.textContent = title;
  const descEl = $('#hero-desc');
  descEl.textContent = desc;
  descEl.hidden = !desc;
  setIcon('#hero-pill-ico', pillIcon);
  $('#hero-pill-text').textContent = pillText;

  const actionBtn = $('#hero-action-btn');
  if (action) {
    actionBtn.hidden = false;
    actionBtn.dataset.cmd = action.cmd;
    actionBtn.dataset.label = action.label;
    actionBtn.className = `btn btn-lg ${action.cls}`;
    actionBtn.disabled = false;
    actionBtn.innerHTML = `<svg><use href="#${action.icon}"/></svg><span>${esc(action.label)}</span>`;
  } else {
    actionBtn.hidden = true;
    actionBtn.dataset.cmd = '';
  }

  if (kindChanged) {
    const first = lastHeroKind === null;
    lastHeroKind = kind;
    const ghost = $('#hero-ghost');
    if (ghost) ghost.textContent = GHOST_TEXT[kind] || 'AMAN';
    if (!first) {
      hero.classList.remove('state-enter');
      void hero.offsetWidth;
      hero.classList.add('state-enter');
      clearTimeout(heroAnimTimer);
      heroAnimTimer = setTimeout(() => hero.classList.remove('state-enter'), 760);
      if (kind === 'danger') burstHeroParticles();
    }
  }

  updateAges();
}

/* ---------- Render: notice & onboarding ---------- */
function renderNotice() {
  const notice = $('#notice');
  const titleEl = $('#notice-title');
  const detailEl = $('#notice-detail');
  const actionBtn = $('#notice-action');
  const kind = statusKind();
  const t = state.telemetry;
  noticeAction = null;

  let tone = '';
  let title = '';
  let detail = '';
  let actionLabel = '';
  let actionType = '';

  if (kind === 'danger') {
    // The hero carries the only primary alarm action. Keep context here.
    if (t.pendingAlarm && !t.bahaya) {
      tone = 'amber';
      title = 'Pemicu terakhir: ' + ['', 'gas', 'api', 'gas dan api'][t.pendingAlarm];
      detail = 'Konfirmasi mematikan suara tanpa menghapus riwayat insiden.';
    }
  } else if (kind === 'danger-muted') {
    tone = 'amber';
    title = 'Pemantauan tetap aktif';
    detail = 'Jika sumber bahaya baru terdeteksi, buzzer akan berbunyi lagi.';
  } else if (kind === 'warmup') {
    tone = 'amber';
    title = 'Pemanasan sensor gas';
    detail = `Sekitar ${Math.max(1, t.warmupLeft || 0)} detik lagi. Alarm gas mulai aktif setelah pemanasan selesai.`;
  } else if (kind === 'offline') {
    if (wifiSetupActive()) {
      tone = 'sky';
      title = 'Mode atur Wi-Fi sedang aktif';
      detail = 'Sambungkan HP ke Wi-Fi LPG-Guard-Setup dengan sandi hotspot dari Serial Monitor (kirim ?, 115200 baud). Halaman setup biasanya terbuka otomatis di http://lpg.guard (cadangan: http://192.168.4.1). Pilih Wi-Fi/hotspot HP 2,4 GHz, masukkan sandi Wi-Fi dan KUNCI_ALAT, lalu simpan. ESP32 restart dan online otomatis.';
      actionLabel = 'Lihat panduan Wi-Fi';
      actionType = 'wifi_guide';
    } else {
      tone = 'amber';
      title = 'Perangkat terputus';
      const age = lastReceivedLocal != null ? Date.now() - lastReceivedLocal : 0;
      detail = t.bahaya
        ? `Data terakhir ${ageText(age)}. Sebelum terputus, terdeteksi ${causeShort(t)}. Periksa daya ESP32 dan koneksi Wi-Fi.`
        : `Data terakhir ${ageText(age)}. Kondisi gas dan api sekarang belum diketahui. Periksa daya ESP32 dan koneksi Wi-Fi.`;
      actionLabel = 'Panduan Wi-Fi & perangkat';
      actionType = 'wifi_guide';
    }
  } else if (kind === 'safe' && t.valveTutup) {
    const reason = valveBlock(true);
    tone = reason ? 'amber' : 'sky';
    title = 'Perintah tutup aktif';
    detail = reason || 'Hanya operator yang bisa meminta buka. Posisi katup tidak diukur.';
    if (!reason) {
      actionLabel = 'Buka katup';
      actionType = 'valve_open';
    }
  } else if (kind === 'never') {
    tone = 'sky';
    title = 'Menunggu perangkat terhubung';
    detail = 'Nyalakan ESP32. Jika Wi-Fi belum diatur, sambungkan HP ke hotspot LPG-Guard-Setup (sandi dari Serial Monitor, kirim ?) — halaman setup terbuka otomatis di http://lpg.guard.';
    actionLabel = 'Lihat langkah koneksi';
    actionType = 'wifi_guide';
  }

  if (!title) {
    notice.hidden = true;
    return;
  }
  notice.hidden = false;
  notice.className = `notice tone-${tone}`;
  titleEl.textContent = title;
  detailEl.textContent = detail;
  if (actionLabel) {
    noticeAction = { type: actionType };
    actionBtn.hidden = false;
    actionBtn.textContent = actionLabel;
  } else {
    actionBtn.hidden = true;
  }
}

function renderOnboard() {
  const kind = statusKind();
  $('#onboard').hidden = !(kind === 'never' || (kind === 'offline' && wifiSetupActive()));
}

/* ---------- Render: summary ---------- */
function setTile(id, val, sub, tone) {
  const tile = $(`#${id}`);
  tile.dataset.tone = tone;
  $(`#${id}-val`).textContent = val;
  $(`#${id}-sub`).textContent = sub;
}

function renderSummary() {
  const t = state.telemetry;
  const online = !!state.device?.online;
  const kind = statusKind();
  const pending = state.command?.pending;
  const busy = actionBusy || !!pending;

  if (!t) {
    setTile('tile-buzzer', '—', 'Menunggu data', 'neutral');
    setTile('tile-valve', '—', 'Menunggu data', 'neutral');
    setTile('tile-gas', '—', 'Belum ada data', 'neutral');
    setTile('tile-api', '—', 'Belum ada data', 'neutral');
  } else {
    if (!online) {
      setTile('tile-buzzer', '—', 'Tidak diketahui', 'stale');
      setTile('tile-valve', t.valveTutup ? 'TUTUP' : 'BUKA', 'Data terakhir', 'stale');
    } else {
      if (t.pendingAlarm||t.bahaya && !t.buzzerMuted) setTile('tile-buzzer', 'BUNYI', 'Alarm aktif', 'danger');
      else if (t.bahaya && t.buzzerMuted) setTile('tile-buzzer', 'DIAM', 'Bahaya tetap aktif', 'warn');
      else if (t.buzzerNyala) setTile('tile-buzzer', 'TES', 'Uji 1,5 dtk', 'info');
      else setTile('tile-buzzer', 'SIAP', 'Tidak berbunyi', 'ok');

      if (t.valveTutup) {
        const auto = t.bahaya || t.pendingAlarm;
        setTile('tile-valve', 'TUTUP', auto ? 'Alarm' : 'Relay OFF', auto ? 'danger' : 'warn');
      } else {
        setTile('tile-valve', 'BUKA', 'Relay ON', 'warn');
      }
    }

    if (!t.gasEnabled) setTile('tile-gas', 'OFF', 'Nonaktif', 'neutral');
    else if (online && t.warmup && !t.adaGas) setTile('tile-gas', 'PANAS', `Sisa ${Math.max(0, t.warmupLeft || 0)} dtk`, 'warn');
    else {
      const val = `${t.gasDelta >= 0 ? '+' : ''}${t.gasDelta}`;
      setTile('tile-gas', val, online ? `Baseline ${t.gasBaseline}` : 'Data terakhir', online ? (t.adaGas ? 'danger' : 'ok') : 'stale');
    }

    if (!t.flameEnabled) setTile('tile-api', '—', 'Menunggu sensor', 'neutral');
    else if (online && !state.demo && !t.adaApi && t.api === 4095) setTile('tile-api', '4095', 'Cek sensor', 'warn');
    else setTile('tile-api', String(t.api), online ? `Batas < ${t.flameThreshold}` : 'Data terakhir', online ? (t.adaApi ? 'danger' : 'ok') : 'stale');
  }
}

/* ---------- Render: Wi-Fi aktif di Monitor ---------- */
function wifiSignalInfo(rssi) {
  if (rssi == null || !Number.isFinite(rssi)) return { level: 0, label: 'Sinyal tidak diketahui' };
  if (rssi >= -60) return { level: 4, label: 'Kuat' };
  if (rssi >= -70) return { level: 3, label: 'Bagus' };
  if (rssi >= -80) return { level: 2, label: 'Sedang' };
  return { level: 1, label: 'Lemah' };
}

function renderMonitorWifi() {
  const card = $('#monitor-wifi');
  if (!card) return;
  const t = state?.telemetry;
  const online = !!state?.device?.online;
  const setupActive = wifiSetupActive();
  let cardState = 'idle';
  let ssid = 'Belum terhubung';
  let meta = 'Menunggu data perangkat';
  let tagText = 'Menunggu';
  let tagTone = '';
  let bars = 0;
  let btnLabel = 'Panduan Wi-Fi';

  if (state?.demo) {
    cardState = 'online';
    ssid = t?.ssid || 'Simulasi lokal';
    meta = 'Mode demo · bukan perangkat fisik';
    tagText = 'Demo';
    tagTone = 'sky';
    bars = 4;
  } else if (setupActive) {
    cardState = 'setup';
    ssid = 'LPG-Guard-Setup';
    meta = 'Mode atur Wi-Fi aktif · sambungkan HP ke hotspot setup';
    tagText = 'Mode setup';
    tagTone = 'sky';
    btnLabel = 'Lihat panduan';
  } else if (t && online) {
    cardState = 'online';
    ssid = t.ssid || 'Tidak diketahui';
    const sig = wifiSignalInfo(t.rssi);
    bars = sig.level;
    const parts = [];
    if (t.ip) parts.push(`IP ${t.ip}`);
    if (t.rssi != null) parts.push(`${t.rssi} dBm · ${sig.label}`);
    meta = parts.join(' · ') || 'Terhubung ke Wi-Fi';
    tagText = 'Terhubung';
    tagTone = 'mint';
    if (t.bahaya || t.pendingAlarm) meta += ' · tidak bisa diganti saat alarm';
    else if (isOperator()) btnLabel = 'Ganti Wi-Fi';
  } else if (t) {
    cardState = 'offline';
    ssid = t.ssid ? `Terakhir: ${t.ssid}` : 'Tidak terhubung';
    meta = 'Perangkat tidak mengirim data · periksa daya/hotspot';
    tagText = 'Terputus';
    tagTone = 'amber';
  }

  card.dataset.state = cardState;
  $('#monitor-wifi-ssid').textContent = ssid;
  $('#monitor-wifi-meta').textContent = meta;
  $('#monitor-wifi-bars').dataset.level = String(bars);
  setTag($('#monitor-wifi-tag'), tagText, tagTone);
  const btn = $('#monitor-wifi-btn');
  if (btn) {
    btn.disabled = false;
    const label = $('#monitor-wifi-btn-label');
    if (label) label.textContent = btnLabel;
    btn.setAttribute('aria-label', `${btnLabel} — Wi-Fi saat ini ${ssid}`);
    btn.title = btnLabel;
  }
}

function handleMonitorWifiClick() {
  if (!state) return;
  if (!isOperator()) {
    goWifiGuide();
    return;
  }
  if (!state.device?.online) {
    goWifiGuide();
    return;
  }
  if (actionBusy || state.command?.pending) {
    toast('Menunggu perintah sebelumnya selesai.', 'info');
    return;
  }
  const t = state.telemetry;
  if (t?.bahaya || t?.pendingAlarm) {
    toast('Ganti Wi-Fi tidak bisa saat alarm aktif atau belum diakui. Akui alarm dulu.', 'info', 5200);
    return;
  }
  if (canWifiSetup()) openSheet('wifi');
  else goWifiGuide();
}

/* ---------- Render: sensors (speedometer gauge) ---------- */
const SVG_NS = 'http://www.w3.org/2000/svg';
const GAUGE = {
  cx: 140,
  cy: 114,
  start: 150,
  sweep: 240,
  len: 2 * Math.PI * 90 * (240 / 360),
};

function gaugePoint(r, angle) {
  const rad = (angle * Math.PI) / 180;
  return [GAUGE.cx + r * Math.cos(rad), GAUGE.cy + r * Math.sin(rad)];
}

function gaugeArc(r, from, to) {
  if (to - from < 0.5) return '';
  const [x1, y1] = gaugePoint(r, from);
  const [x2, y2] = gaugePoint(r, to);
  const large = to - from > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function ensureGaugeTicks(svg) {
  if (svg.dataset.ticks === '1') return;
  const host = svg.querySelector('.gauge-ticks');
  if (!host) return;
  for (let i = 0; i <= 24; i += 1) {
    const major = i % 2 === 0;
    const angle = GAUGE.start + (i / 24) * GAUGE.sweep;
    const [x1, y1] = gaugePoint(major ? 70 : 74.5, angle);
    const [x2, y2] = gaugePoint(80, angle);
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', x1.toFixed(2));
    line.setAttribute('y1', y1.toFixed(2));
    line.setAttribute('x2', x2.toFixed(2));
    line.setAttribute('y2', y2.toFixed(2));
    line.setAttribute('class', major ? 'gauge-tick is-major' : 'gauge-tick');
    host.append(line);
  }
  svg.dataset.ticks = '1';
}

function updateGauge(prefix, { ratio = 0, thresholdRatio = null, warnFrom = null } = {}) {
  const svg = $(`#${prefix}-gauge`);
  if (!svg) return;
  ensureGaugeTicks(svg);
  const r = clamp(ratio, 0, 1);
  const fill = svg.querySelector('.gauge-fill');
  if (fill) {
    fill.style.strokeDasharray = GAUGE.len.toFixed(2);
    fill.style.strokeDashoffset = (GAUGE.len * (1 - r)).toFixed(2);
  }
  const needle = svg.querySelector('.gauge-needle');
  if (needle) needle.style.transform = `rotate(${(r * GAUGE.sweep - 120).toFixed(2)}deg)`;

  const warn = svg.querySelector('.gauge-zone-warn');
  const danger = svg.querySelector('.gauge-zone-danger');
  const mark = svg.querySelector('.gauge-mark');
  if (thresholdRatio == null) {
    if (warn) warn.setAttribute('d', '');
    if (danger) danger.setAttribute('d', '');
    if (mark) mark.style.opacity = '0';
    return;
  }
  const th = clamp(thresholdRatio, 0, 1);
  const thAngle = GAUGE.start + th * GAUGE.sweep;
  if (danger) danger.setAttribute('d', gaugeArc(102, thAngle, GAUGE.start + GAUGE.sweep));
  const warnRatio = warnFrom == null ? Math.max(0, th - 0.12) : clamp(warnFrom, 0, th);
  if (warn) warn.setAttribute('d', gaugeArc(102, GAUGE.start + warnRatio * GAUGE.sweep, thAngle));
  if (mark) {
    mark.style.opacity = '1';
    const [x1, y1] = gaugePoint(82, thAngle);
    const [x2, y2] = gaugePoint(98, thAngle);
    const [dx, dy] = gaugePoint(102, thAngle);
    const line = mark.querySelector('line');
    if (line) {
      line.setAttribute('x1', x1.toFixed(2));
      line.setAttribute('y1', y1.toFixed(2));
      line.setAttribute('x2', x2.toFixed(2));
      line.setAttribute('y2', y2.toFixed(2));
    }
    const dot = mark.querySelector('circle');
    if (dot) {
      dot.setAttribute('cx', dx.toFixed(2));
      dot.setAttribute('cy', dy.toFixed(2));
    }
  }
}

function paintClassic(key, t, enabled, warm, detail) {
  const gas = key === 'gas';
  const margin = t?.gasMargin || 400;
  const max = Math.max(1, margin * 2);
  const threshold = gas ? margin / max : 1 - (t?.flameThreshold || 1500) / 4095;
  const ratio = !enabled || warm ? 0 : gas ? t.gasDelta / max : 1 - t.api / 4095;
  const delta = enabled && gas ? (t.gasDelta >= 0 ? '+' : '') + t.gasDelta : '';
  $(`#${key}-value`).textContent = !enabled ? '–' : warm ? Math.max(0,t.warmupLeft || 0) : gas ? delta : t.api;
  $(`#${key}-unit`).textContent = warm ? 'detik pemanasan' : gas ? 'Δ ADC dari baseline' : 'ADC';
  $(`#${key}-threshold-label`).textContent = !enabled ? '–' : gas ? `Ambang +${margin}` : `Batas < ${t.flameThreshold}`;
  if (gas) $('#gas-max-label').textContent = enabled ? `+${max}` : '–';
  updateGauge(key, {ratio, thresholdRatio: enabled ? threshold : null, warnFrom:threshold - 0.1});
  $(`#${key}-gauge`).setAttribute('aria-label', `${gas ? 'Gas' : 'Api'}: ${enabled ? t[key] + ' ADC' : '–'}. ${detail}`);
}

const DIAL = { cx:140, cy:126, start:150, sweep:240 };

function dialPoint(radius, angle) {
  const rad = angle * Math.PI / 180;
  return [DIAL.cx + radius * Math.cos(rad), DIAL.cy + radius * Math.sin(rad)]
    .map(x => x.toFixed(2)).join(' ');
}

function dialArc(radius, from, to) {
  if (to <= from) return '';
  return `M${dialPoint(radius,from)} A${radius} ${radius} 0 ${to-from>180 ? 1 : 0} 1 ${dialPoint(radius,to)}`;
}

// Static dial geometry. Only the arc, pointer and numbers change with telemetry.
function prepareDial(svg) {
  const arc = dialArc(101, DIAL.start, DIAL.start + DIAL.sweep);
  for (const ring of svg.querySelectorAll('.dial-track, .dial-fill')) ring.setAttribute('d', arc);
  const ticks = ['', ''];
  for (let i=0; i<=48; i++) {
    const angle = DIAL.start + i * DIAL.sweep / 48;
    const major = i % 4 === 0;
    ticks[Number(major)] += `M${dialPoint(major ? 76 : 82,angle)}L${dialPoint(88,angle)}`;
  }
  svg.querySelector('.dial-minor').setAttribute('d',ticks[0]);
  svg.querySelector('.dial-major').setAttribute('d',ticks[1]);
  svg.dataset.ready = '1';
}

function paintDial(key, value, limit, max, unit, label) {
  const svg = $(`#${key}-dial`);
  if (!svg.dataset.ready) prepareDial(svg);
  const gas = key === 'gas';
  // Both pointers advance towards the red zone. A smaller flame ADC means a stronger signal.
  const ratio = n => clamp(gas ? n / max : 1 - n / max, 0, 1);
  const active = Number.isFinite(value) && Number.isFinite(limit);
  const fraction = active ? ratio(value) : 0;
  const angle = ratio(limit) * DIAL.sweep + DIAL.start;
  const icon = cls => svg.querySelector('.dial-' + cls);
  svg.classList.toggle('idle', !active);
  icon('fill').style.strokeDashoffset = String(100 * (1 - fraction));
  icon('pointer').style.transform = `rotate(${fraction * DIAL.sweep - 120}deg)`;
  icon('limit').setAttribute('transform', `rotate(${angle - 270} 140 126)`);
  icon('zone').setAttribute('d', active ? dialArc(115,angle,390) : '');
  icon('normal').setAttribute('d', active ? dialArc(115,150,angle) : '');
  icon('min').textContent = active ? (gas ? 0 : max) : '';
  icon('max').textContent = active ? (gas ? max : 0) : '';
  icon('value').textContent = value ?? '–';
  icon('unit').textContent = unit;
  icon('caption').textContent = active ? `Alarm ${gas ? '>' : '<'} ${limit}` : '';
  svg.setAttribute('aria-label', `${gas ? 'Gas' : 'Api'}: ${value ?? '–'} ${unit}. ${label}. ${icon('caption').textContent}`);
}

// Keep gaps visible when the device misses a run of samples.
function renderTrace(key) {
  const trace = $(`#${key}-trace`);
  const end = samples.at(-1)?.t;
  if (trace.dataset.stamp === String(end)) return;
  trace.dataset.stamp = String(end);
  const points = samples.filter(p => p.t > end - 60000 && Number.isFinite(p[key]) &&
    (key === 'gas' ? p.gasEnabled && !p.warmup : p.flameEnabled));
  if (points.length < 2) {
    trace.setAttribute('d','');
    return;
  }
  const vals = points.map(p => p[key]);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const mid = (lo + hi) / 2;
  const span = Math.max(hi-lo, key === 'gas' ? 180 : 500);
  trace.setAttribute('d',points.map((p,i) => {
    const x = 120 - (end-p.t)/500;
    const y = 15 - 24 * (p[key]-mid)/span;
    return `${!i || p.t - points[i-1].t > 5000 ? 'M':'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(''));
}

function renderSensors() {
  const t = state.telemetry;
  const online = Boolean(state.device?.online);
  for (const key of ['gas','api']) {
    const gas = key === 'gas';
    const enabled = gas ? t?.gasEnabled : t?.flameEnabled;
    const danger = enabled && (gas ? t.adaGas : t.adaApi);
    const warm = enabled && gas && t.warmup && !danger;
    const fault = enabled && gas && t.fault;
    const saturated = enabled && !gas && !danger && t.api === 4095 && !state.demo;
    const card = $(`#${key}-card`);
    card.classList.toggle('is-danger', Boolean(danger));
    card.classList.toggle('is-stale', Boolean(t && !online));
    card.classList.toggle('is-disabled', !enabled);
    card.classList.toggle('is-warn', Boolean((warm || saturated) && online));
    let label = 'Menunggu', tone = '', detail = 'Menunggu data perangkat';
    let value = null, limit = null, max = 4095, unit = 'ADC';
    if (t && !enabled) {
      label = 'Nonaktif';
      detail = 'Sensor tidak aktif';
    } else if (warm) {
      label = 'Pemanasan'; tone = 'amber';
      value = Math.max(0,t.warmupLeft || 0);
      unit = 'detik';
      detail = `Pembacaan awal ${t.gas} ADC`;
    } else if (enabled) {
      value = t[key];
      limit = gas ? t.gasBaseline + t.gasMargin : t.flameThreshold;
      // Use raw ADC on the dial and the chart. Expand the gas scale for large readings.
      if (gas) max = Math.min(4095, Math.max(50,Math.ceil(limit * 1.6 / 50)*50));
      if (value > max) max = 4095;
      label = fault ? 'Periksa sinyal' : danger ? 'Terdeteksi' : saturated ? 'Cek sensor' : 'Normal';
      tone = danger || fault ? 'coral' : saturated ? 'amber' : 'mint';
      detail = gas ? `Baseline ${t.gasBaseline} · Δ ${t.gasDelta > 0 ? '+' : ''}${t.gasDelta}`
        : saturated ? 'ADC maksimum. Cek sambungan sensor.' : 'ADC lebih rendah = sinyal api lebih kuat';
      if (fault) detail = 'Pembacaan gas bermasalah';
    }
    if (t && !online) {
      label = danger ? 'Alarm terakhir' : 'Data lama'; tone = danger ? 'coral' : '';
      detail = 'Terputus · data terakhir';
    }
    setTag($(`#${key}-badge`),label,tone);
    $(`#${key}-foot`).textContent = detail;
    if (document.documentElement.dataset.layout === 'classic') {
      paintClassic(key,t,enabled,warm,detail);
    } else {
      paintDial(key,value,limit,max,unit,label);
      renderTrace(key);
    }
  }
}

for (const btn of $$('[data-trend]')) {
  btn.addEventListener('click', () => {
    chartMetric = btn.dataset.trend;
    chartRange = '1m';
    rangeSamples = null;
    syncChartControls();
    renderChart();
    scrollToEl('#chart-card');
    $('#chart-metric .is-active')?.focus({preventScroll:true});
  });
}

/* ---------- Render: chart ---------- */
function currentChartPoints() {
  const metric = chartMetric;
  const rangeMs = RANGE_MS[chartRange];
  const now = nowServer();
  const from = now - rangeMs;
  const base = rangeMs > SAMPLE_WINDOW_MS ? (rangeSamples || []) : samples;
  const points = base
    .filter((p) => p.t >= from && p.t <= now + 5000)
    .filter((p) => (metric === 'gas' ? !p.warmup && p.gasEnabled !== false : p.flameEnabled !== false));
  return { points, from, now, rangeMs, metric };
}

function renderChart() {
  if (!chartSvg || activeTab !== 'monitor') return;
  chartTooltip.hidden = true;
  const t = state?.telemetry;
  const metric = chartMetric;
  const enabled = metric === 'gas' ? (t ? t.gasEnabled : true) : (t ? t.flameEnabled : false);

  if (!enabled) {
    chartSvg.innerHTML = '';
    chartSvg.removeAttribute('viewBox');
    chartGeom = null;
    chartEmpty.hidden = false;
    chartEmpty.textContent =
      metric === 'api'
        ? 'Grafik api muncul otomatis begitu sensor api KY-026 terpasang dan mengirim data.'
        : 'Sensor gas dinonaktifkan di firmware.';
    $('#chart-summary').textContent = '';
    setChartStats([]);
    return;
  }

  const { points, from, now } = currentChartPoints();
  if (!points.length) {
    chartSvg.innerHTML = '';
    chartSvg.removeAttribute('viewBox');
    chartGeom = null;
    chartEmpty.hidden = false;
    chartEmpty.textContent = RANGE_MS[chartRange] > SAMPLE_WINDOW_MS && rangeSamples === null
      ? 'Memuat data grafik…'
      : state?.telemetry
        ? 'Mengumpulkan data grafik…'
        : 'Belum ada data sensor. Grafik akan terisi otomatis saat perangkat mengirim data.';
    $('#chart-summary').textContent = '';
    setChartStats([]);
    return;
  }

  chartEmpty.hidden = true;

  const width = Math.max(280, Math.round(chartWrap.clientWidth || 600));
  const height = width < 520 ? 210 : 252;
  const padL = 46;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const latest = points[points.length - 1];
  const threshold = metric === 'gas' ? latest.gasBaseline + latest.gasMargin : latest.flameThreshold;
  const baseline = metric === 'gas' ? latest.gasBaseline : null;

  const vals = points.map((p) => (metric === 'gas' ? p.gas : p.api));
  let vmin = Math.min(...vals, threshold);
  let vmax = Math.max(...vals, threshold);
  if (baseline != null) {
    vmin = Math.min(vmin, baseline);
    vmax = Math.max(vmax, baseline);
  }
  if (vmax - vmin < 40) {
    const mid = (vmax + vmin) / 2;
    vmin = mid - 20;
    vmax = mid + 20;
  }
  const pad = (vmax - vmin) * 0.14;
  vmin = Math.max(0, Math.floor((vmin - pad) / 10) * 10);
  vmax = Math.min(4095, Math.ceil((vmax + pad) / 10) * 10);
  if (vmax <= vmin) vmax = vmin + 10;

  const xOf = (ms) => padL + ((ms - from) / (now - from)) * plotW;
  const yOf = (v) => padT + ((vmax - v) / (vmax - vmin)) * plotH;

  const pts = points.map((p) => {
    const value = metric === 'gas' ? p.gas : p.api;
    const danger = metric === 'gas' ? p.gas - p.gasBaseline > p.gasMargin : p.api < p.flameThreshold;
    return { x: xOf(p.t), y: yOf(value), t: p.t, value, danger };
  });

  const runs = [];
  let current = null;
  for (const pt of pts) {
    const color = pt.danger ? 'danger' : 'normal';
    if (!current) {
      current = { color, pts: [pt] };
      runs.push(current);
      continue;
    }
    const prev = current.pts[current.pts.length - 1];
    const gap = pt.t - prev.t > 7000;
    if (gap) {
      current = { color, pts: [pt] };
      runs.push(current);
    } else if (color !== current.color) {
      current.pts.push(pt);
      current = { color, pts: [pt] };
      runs.push(current);
    } else {
      current.pts.push(pt);
    }
  }

  const bottom = padT + plotH;
  let html = '<defs><linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0%" stop-color="var(--chart-fill-a)"/>'
    + '<stop offset="100%" stop-color="var(--chart-fill-b)"/>'
    + '</linearGradient></defs>';

  for (let i = 0; i <= 4; i += 1) {
    const val = vmin + ((vmax - vmin) * i) / 4;
    const y = yOf(val);
    html += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1"/>`;
    html += `<text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--chart-axis)" stroke="none" font-family="'DM Mono', monospace" font-size="10.5">${Math.round(val)}</text>`;
  }

  const tickFmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  for (let i = 0; i <= 4; i += 1) {
    const ms = from + ((now - from) * i) / 4;
    const x = xOf(ms);
    const anchor = i === 0 ? 'start' : i === 4 ? 'end' : 'middle';
    html += `<text x="${x.toFixed(1)}" y="${height - 8}" text-anchor="${anchor}" fill="var(--chart-axis)" stroke="none" font-family="'DM Mono', monospace" font-size="10.5">${tickFmt.format(new Date(ms))}</text>`;
  }

  if (baseline != null) {
    const yb = yOf(baseline);
    html += `<line x1="${padL}" y1="${yb.toFixed(1)}" x2="${width - padR}" y2="${yb.toFixed(1)}" stroke="var(--chart-baseline)" stroke-width="1" stroke-dasharray="2 6"/>`;
    const labelY = yb + 13 < bottom ? yb + 13 : yb - 6;
    html += `<text x="${padL + 6}" y="${labelY.toFixed(1)}" text-anchor="start" fill="var(--chart-axis)" stroke="none" font-family="'DM Mono', monospace" font-size="10">Baseline ${Math.round(baseline)}</text>`;
  }

  const yt = yOf(threshold);
  html += `<line x1="${padL}" y1="${yt.toFixed(1)}" x2="${width - padR}" y2="${yt.toFixed(1)}" stroke="var(--chart-threshold)" stroke-opacity="0.85" stroke-width="1.5" stroke-dasharray="5 5"/>`;
  html += `<text x="${width - padR}" y="${Math.max(12, yt - 6).toFixed(1)}" text-anchor="end" fill="var(--chart-threshold)" stroke="none" font-family="'DM Mono', monospace" font-size="10">Ambang ${Math.round(threshold)}</text>`;

  for (const run of runs) {
    const color = run.color === 'danger' ? 'var(--chart-danger)' : 'var(--chart-line)';
    if (run.pts.length > 1) {
      const line = run.pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
      const area = `${line} L${run.pts[run.pts.length - 1].x.toFixed(1)} ${bottom.toFixed(1)} L${run.pts[0].x.toFixed(1)} ${bottom.toFixed(1)} Z`;
      html += run.color === 'danger'
        ? `<path d="${area}" fill="var(--chart-danger-fill)" stroke="none"/>`
        : `<path d="${area}" fill="url(#chartFill)" stroke="none"/>`;
      html += `<path d="${line}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    } else {
      const p = run.pts[0];
      html += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="${color}" stroke="var(--surface)" stroke-width="1.5"/>`;
    }
  }

  for (const pt of pts) {
    if (pt.danger) {
      html += `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3" fill="var(--chart-danger)" stroke="var(--surface)" stroke-width="1.5"/>`;
    }
  }

  const lastPt = pts[pts.length - 1];
  const lastColor = lastPt.danger ? 'var(--chart-danger)' : 'var(--chart-line)';
  html += `<circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="7" fill="${lastColor}" fill-opacity="0.18" stroke="none"/>`;
  html += `<circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="4" fill="${lastColor}" stroke="var(--surface)" stroke-width="2"/>`;

  chartSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  chartSvg.setAttribute('width', String(width));
  chartSvg.setAttribute('height', String(height));
  chartSvg.innerHTML = html;

  chartGeom = { width, height, pts };

  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const lastVal = metric === 'gas' ? latest.gas : latest.api;
  $('#chart-summary').textContent = `${metric === 'gas' ? 'Gas' : 'Api'} terakhir ${lastVal} ADC`;
  setChartStats(vals);
}

function setChartStats(vals) {
  const nowEl = $('#chart-stat-now');
  const avgEl = $('#chart-stat-avg');
  const maxEl = $('#chart-stat-max');
  const minEl = $('#chart-stat-min');
  if (!vals.length) {
    nowEl.textContent = '—';
    avgEl.textContent = '—';
    maxEl.textContent = '—';
    minEl.textContent = '—';
    return;
  }
  const sum = vals.reduce((a, b) => a + b, 0);
  nowEl.textContent = String(Math.round(vals[vals.length - 1]));
  avgEl.textContent = String(Math.round(sum / vals.length));
  maxEl.textContent = String(Math.round(Math.max(...vals)));
  minEl.textContent = String(Math.round(Math.min(...vals)));
}

function handleChartPointer(event) {
  if (!chartGeom || !chartGeom.pts.length) return;
  const rect = chartSvg.getBoundingClientRect();
  if (!rect.width) return;
  const scale = rect.width / chartGeom.width;
  const x = (event.clientX - rect.left) / scale;
  let nearest = null;
  let best = Infinity;
  for (const pt of chartGeom.pts) {
    const dist = Math.abs(pt.x - x);
    if (dist < best) {
      best = dist;
      nearest = pt;
    }
  }
  if (!nearest || best > 42) {
    chartTooltip.hidden = true;
    return;
  }
  chartTooltip.hidden = false;
  chartTooltip.classList.toggle('is-danger', nearest.danger);
  chartTooltip.innerHTML = `<div>${formatTime(new Date(nearest.t).toISOString())} WIB</div>`
    + `<div><strong>${Math.round(nearest.value)} ADC</strong> · ${nearest.danger ? 'melewati ambang' : 'normal'}</div>`;
  const left = clamp(nearest.x * scale, 82, Math.max(82, rect.width - 82));
  const top = Math.max(36, nearest.y * scale);
  chartTooltip.style.left = `${left}px`;
  chartTooltip.style.top = `${top}px`;
}

function syncChartControls() {
  $$('#chart-metric [data-metric]').forEach((btn) => {
    const on = btn.dataset.metric === chartMetric;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('#chart-range [data-range]').forEach((btn) => {
    const on = btn.dataset.range === chartRange;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}

/* ---------- Render: valve ---------- */
function valveBlock(open) {
  if (!isOperator()) return 'Hanya operator yang dapat mengontrol katup.';
  if (!state?.device?.online || !state.telemetry) return 'Tunggu ESP32 terhubung kembali.';
  if (actionBusy || state.command?.pending) return 'Menunggu konfirmasi perangkat.';
  if (!open) return '';
  if (linkDown || lastReceivedLocal == null || Date.now() - lastReceivedLocal > (state.device.onlineMs ?? 8000))
    return 'Data belum diperbarui. Tunggu koneksi pulih.';
  return valveOpenBlock(state.telemetry);
}

function renderValve() {
  const t = state.telemetry;
  const online = !!state.device?.online;
  const pending = state.command?.pending;
  const tile = $('#valve-tile');
  const badge = $('#valve-badge');
  const title = $('#valve-title');
  const desc = $('#valve-desc');
  const btn = $('#valve-btn');
  const note = $('#valve-note');

  if (!t) {
    tile.dataset.tone = 'stale';
    setTag(badge, '—');
    title.textContent = '—';
    desc.textContent = 'Menunggu data perangkat.';
    btn.textContent = 'Tutup katup';
    btn.className = 'btn btn-ghost btn-block';
    btn.disabled = true;
    btn.dataset.cmd = '';
    note.textContent = 'Posisi fisik katup tidak diukur.';
    return;
  }

  const closed = t.valveTutup;
  const alarm = t.bahaya || t.pendingAlarm;
  const inconsistent = t.relayNyala === closed || (alarm && !closed);
  tile.dataset.tone = !online ? 'stale' : inconsistent || alarm ? 'closed' : closed ? 'manual' : 'open';
  title.textContent = closed ? 'TUTUP' : 'BUKA';
  if (!online) setTag(badge, 'Data lama');
  else if (inconsistent) setTag(badge, 'Periksa relay', 'coral');
  else if (alarm) setTag(badge, 'Alarm', 'coral');
  else setTag(badge, closed ? 'Tutup aktif' : 'Buka aktif', 'amber');
  desc.textContent = (online ? 'GPIO27' : 'Terakhir') + (t.relayNyala ? ' · Relay ON' : ' · Relay OFF');
  const wantOpen = closed;
  const command = wantOpen ? 'valve_open' : 'valve_close';
  let label = wantOpen ? 'Buka katup' : 'Tutup katup';
  if (actionBusy) label = 'Mengirim…';
  else if (pending) label = 'Menunggu perangkat…';
  btn.textContent = label;
  btn.dataset.cmd = command;
  btn.className = `btn btn-block ${wantOpen ? 'btn-accent' : 'btn-ghost'}`;

  const reason = valveBlock(wantOpen);
  btn.disabled = !!reason;
  const hint = inconsistent ? 'Perintah relay tidak konsisten. Periksa perangkat.' :
    reason || (closed ? 'Operator dapat meminta buka setelah memeriksa lokasi.' : 'Operator dapat meminta tutup sekarang.');
  note.textContent = hint + ' Posisi fisik katup tidak diukur.';
}

/* ---------- Render: demo ---------- */
function renderDemo() {
  const card = $('#demo-card');
  const isDemo = !!state?.demo;
  card.hidden = !isDemo;
  if (!isDemo) return;
  const sc = state.demoScenario || { gas: false, api: false };
  const can = isOperator() && !!state.device?.online && !actionBusy && !state.command?.pending;
  const gasBtn = $('#demo-gas');
  const apiBtn = $('#demo-api');
  gasBtn.disabled = !can;
  apiBtn.disabled = !can;
  gasBtn.setAttribute('aria-pressed', sc.gas ? 'true' : 'false');
  apiBtn.setAttribute('aria-pressed', sc.api ? 'true' : 'false');
  $('#demo-gas-text').textContent = sc.gas ? 'Aktif — sensor gas dipicu' : 'Mati';
  $('#demo-api-text').textContent = sc.api ? 'Aktif — sensor api dipicu' : 'Mati';
  const reset = $('#demo-reset');
  reset.disabled = !can || (!sc.gas && !sc.api);
}

/* ---------- Render: events ---------- */
function eventTone(level) {
  if (level === 'danger') return 'coral';
  if (level === 'warn') return 'amber';
  if (level === 'ok') return 'mint';
  return 'sky';
}

function eventIcon(ev) {
  const text = `${ev.title} ${ev.detail}`.toLowerCase();
  if (text.includes('gas')) return 'i-gas';
  if (text.includes('api') || text.includes('kebakaran')) return 'i-flame';
  if (text.includes('buzzer')) return 'i-bell';
  if (text.includes('katup') || text.includes('relay')) return 'i-valve';
  if (text.includes('wifi') || text.includes('wi-fi') || text.includes('terhubung') || text.includes('terputus')) return 'i-wifi';
  if (text.includes('pemanasan') || text.includes('sensor')) return 'i-activity';
  if (text.includes('nyala ulang') || text.includes('restart')) return 'i-refresh';
  return 'i-info';
}

function recentRowHtml(ev) {
  const tone = eventTone(ev.level);
  const detail = ev.detail ? `<p class="event-detail">${esc(ev.detail)}</p>` : '';
  return `<li class="event-row"><span class="event-ico tone-${tone}"><svg><use href="#${eventIcon(ev)}"/></svg></span><div><div class="event-title">${esc(ev.title)}</div>${detail}</div><time class="event-time" datetime="${esc(ev.at)}">${esc(formatTime(ev.at))}</time></li>`;
}

function historyCardHtml(ev) {
  const tone = eventTone(ev.level);
  const typeLabel = ev.type === 'alarm' ? 'Bahaya' : ev.type === 'control' ? 'Kontrol' : 'Perangkat';
  const detail = ev.detail ? `<p class="list-detail">${esc(ev.detail)}</p>` : '';
  return `<article class="list-card"><span class="event-ico tone-${tone}"><svg><use href="#${eventIcon(ev)}"/></svg></span><div class="list-body"><div class="list-title">${esc(ev.title)}</div>${detail}<div class="list-meta"><span class="tag tag-${tone}">${typeLabel}</span><span>${esc(formatDayNum(ev.at))} ${esc(formatMonthShort(ev.at))} ${esc(formatTime(ev.at))} WIB</span></div></div></article>`;
}

function renderRecentEvents() {
  const list = $('#recent-events');
  const events = (state?.events || []).slice(0, 5);
  if (!events.length) {
    list.innerHTML = '<li class="empty-row">Belum ada kejadian.</li>';
    return;
  }
  list.innerHTML = events.map(recentRowHtml).join('');
}

/* ---------- Render: shortcuts & FAB ---------- */
function renderShortcuts() {
  const t = state?.telemetry;
  const online = !!state?.device?.online;
  const kind = statusKind();
  const pending = state.command?.pending;
  const busy = actionBusy || !!pending;
  const op = isOperator();

  const muteBtn = $('#shortcut-mute');
  if (kind === 'danger-muted') {
    $('#shortcut-mute-label').textContent = 'Nyalakan Buzzer';
    muteBtn.dataset.cmd = 'unmute';
    muteBtn.dataset.label = 'Nyalakan buzzer';
  } else {
    $('#shortcut-mute-label').textContent = 'Matikan Buzzer';
    muteBtn.dataset.cmd = 'mute';
    muteBtn.dataset.label = 'Matikan buzzer';
  }
  muteBtn.disabled = !(op && online && (kind === 'danger' || kind === 'danger-muted') && !busy);

  const valveBtn = $('#shortcut-valve');
  const wantOpen = !!t?.valveTutup;
  $('#shortcut-valve-label').textContent = wantOpen ? 'Buka Katup' : 'Tutup Katup';
  valveBtn.dataset.cmd = wantOpen ? 'valve_open' : 'valve_close';
  valveBtn.dataset.label = wantOpen ? 'Buka katup' : 'Tutup katup';
  valveBtn.disabled = !!valveBlock(wantOpen);
  valveBtn.title = valveBlock(wantOpen);

  $('#shortcut-test').disabled = !(op && online && t && !busy && !t.bahaya);
  $('#shortcut-wifi').disabled = false;
}

function renderFAB() {
  const kind = statusKind();
  const pending = state?.command?.pending;
  const busy = actionBusy || !!pending;
  const op = isOperator();
  const isDanger = kind === 'danger' && op && !busy;
  let icon = 'i-plus';
  let label = 'Kontrol cepat';
  let disabled = false;
  if (op && busy) disabled = true;
  if (op && kind === 'danger') {
    icon = 'i-bell-off';
    label = 'Matikan Buzzer';
  } else if (op && kind === 'danger-muted') {
    icon = 'i-bell';
    label = 'Nyalakan Buzzer';
  }
  $$('[data-fab]').forEach((btn) => {
    btn.classList.toggle('is-danger', isDanger);
    setIcon(btn, icon);
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.disabled = disabled;
  });
}

/* ---------- Render: perangkat ---------- */
let drawSettings;
import('./settings.js').then(({mount})=>{
  drawSettings=mount($('#guard-settings'),api);
  if(state)drawSettings(state,isOperator());
});
function renderDevice() {
  drawSettings?.(state,isOperator());
  const t = state.telemetry;
  const online = !!state.device?.online;
  const d = state.device;
  const pending = state.command?.pending;

  if (!t) setTag($('#device-badge'), 'Menunggu');
  else if (online) setTag($('#device-badge'), 'Online', 'mint');
  else setTag($('#device-badge'), 'Terputus', 'amber');

  $('#info-id').textContent = d.id || '—';
  $('#info-location').textContent = d.location || '—';
  $('#info-fw').textContent = t ? `v${t.fw}` : '—';
  $('#info-uptime').textContent = t ? formatUptime(t.uptime) : '—';
  $('#info-ip').textContent = t?.ip || '—';
  $('#info-ssid').textContent = t?.ssid || (online ? '—' : 'Belum terhubung');
  $('#info-rssi').textContent = t && t.rssi != null ? `${t.rssi} dBm` : '—';
  $('#info-source').textContent = `${state.source}${state.demo ? ' (demo)' : ''}`;
  const relayEl = $('#info-relay');
  if (relayEl) {
    relayEl.textContent = t
      ? (online ? '' : 'Terakhir · ') + (t.relayNyala ? 'ON' : 'OFF') + ' · Posisi tidak diukur'
      : '—';
  }

  const ssidTag = $('#wifi-ssid-tag');
  if (online && t?.ssid) setTag(ssidTag, t.ssid, 'mint');
  else if (wifiSetupActive()) setTag(ssidTag, 'Mode setup', 'sky');
  else setTag(ssidTag, 'Belum terhubung', 'amber');

  $('#info-gas-enabled').textContent = t ? (t.gasEnabled ? 'Aktif' : 'Nonaktif') : '—';
  $('#info-gas-base').textContent = t && t.gasEnabled ? `${t.gasBaseline} ADC` : '—';
  $('#info-gas-margin').textContent = t ? `+${t.gasMargin} ADC` : '—';
  $('#info-gas-hyst').textContent = t ? (t.cfg?.[2]??30)+' ADC' : '—';
  $('#info-flame-enabled').textContent = t ? (t.flameEnabled ? 'Aktif · plug-and-play' : 'Menunggu sensor') : '—';
  $('#info-flame-threshold').textContent = t ? `${t.flameThreshold} ADC` : '—';

  const testBtn = $('#test-buzzer-btn');
  const calBtn = $('#calibrate-btn');
  const busy = actionBusy || !!pending;
  const baseOk = isOperator() && !!t && online && !busy;
  testBtn.disabled = !(baseOk && !t.pendingAlarm && !t.bahaya);
  calBtn.disabled = !(baseOk && t.gasEnabled && !t.warmup && !t.pendingAlarm && !t.bahaya);

  let testNote = '';
  if (!isOperator()) testNote = 'Kontrol pengujian khusus operator.';
  else if (!t) testNote = 'Menunggu data perangkat.';
  else if (!online) testNote = 'Perangkat terputus. Kontrol pengujian dinonaktifkan.';
  else if (pending) testNote = 'Menunggu konfirmasi perangkat…';
  else if (t.bahaya) testNote = 'Tes buzzer dan kalibrasi tidak tersedia saat bahaya aktif.';
  else if (t.warmup) testNote = 'Tes buzzer tersedia. Kalibrasi gas menunggu pemanasan selesai.';
  else if (!t.gasEnabled) testNote = 'Tes buzzer tersedia. Sensor gas nonaktif sehingga kalibrasi tidak tersedia.';
  else testNote = 'Tes buzzer berbunyi tititititi 1,5 detik. Kalibrasi ulang mengatur baseline gas saat udara bersih.';
  if(t?.cfg){
    calBtn.disabled ||= !t.stable||t.fault||!t.valveManual||t.progress>0;
    if(!calBtn.disabled)testNote='Kalibrasi memakai rerata 30 detik terakhir. Pastikan udara bersih.';
    else if(!t.bahaya&&!t.warmup&&isOperator())testNote='Kalibrasi memerlukan sinyal stabil dan katup tertutup manual.';
  }
  $('#test-note').textContent = testNote;

  if (pending) {
    $('#last-command-info').textContent = `Menunggu konfirmasi: ${CMD_LABELS[pending.cmd] || pending.cmd}…`;
  } else if (state.command?.last) {
    const last = state.command.last;
    const status = last.ok ? 'diterima perangkat' : last.reason || (last.timeout ? 'timeout' : 'ditolak perangkat');
    $('#last-command-info').textContent = `Perintah terakhir: ${CMD_LABELS[last.cmd] || last.cmd} · ${status} · ${formatTime(last.at)} WIB`;
  } else {
    $('#last-command-info').textContent = 'Belum ada perintah.';
  }

  // Wi-Fi setup
  const wifiBtn = $('#wifi-setup-btn');
  const wifiNote = $('#wifi-note');
  let wifiDisabled = false;
  let wifiNoteText = '';
  if (!isOperator()) {
    wifiDisabled = true;
    wifiNoteText = 'Khusus operator. Masuk sebagai operator untuk mengganti Wi-Fi ESP32.';
  } else if (state.demo) {
    wifiDisabled = true;
    wifiNoteText = 'Mode demo memakai jaringan lokal. Pada perangkat asli, tombol ini membuka hotspot LPG-Guard-Setup.';
  } else if (!online || !t) {
    wifiDisabled = true;
    wifiNoteText = 'Perangkat sedang tidak terhubung. Ikuti langkah hotspot di atas untuk menghubungkan ulang.';
  } else if (pending || actionBusy) {
    wifiDisabled = true;
    wifiNoteText = 'Menunggu perintah sebelumnya selesai.';
  } else if (t.bahaya || t.pendingAlarm) {
    wifiDisabled = true;
    wifiNoteText = 'Mode atur Wi-Fi tidak bisa dibuka saat alarm masih aktif atau belum diakui.';
  } else {
    wifiNoteText = 'ESP32 akan membuka hotspot LPG-Guard-Setup (sandi dari Serial Monitor, kirim ?) selama 5 menit lalu restart setelah Wi-Fi baru disimpan.';
  }
  wifiBtn.disabled = wifiDisabled;
  wifiNote.textContent = wifiNoteText;
  wifiBtn.title = wifiDisabled ? wifiNoteText : 'Buka hotspot LPG-Guard-Setup';

  // Diagnostics
  const age = lastReceivedLocal != null ? Date.now() - lastReceivedLocal : null;
  $('#diag-age').textContent = age == null ? '—' : ageText(age).replace(' lalu', '');
  let interval = '—';
  if (samples.length >= 2) {
    const tail = samples.slice(-11);
    const diffs = [];
    for (let i = 1; i < tail.length; i += 1) {
      const dt = tail[i].t - tail[i - 1].t;
      if (dt > 200 && dt < 15_000) diffs.push(dt);
    }
    if (diffs.length) {
      const avg = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      interval = (avg / 1000).toFixed(1).replace('.', ',');
    }
  }
  $('#diag-interval').textContent = interval;

  let range = '—';
  const gasSamples = samples.filter((p) => p.gasEnabled !== false).slice(-20).map((p) => p.gas);
  if (gasSamples.length >= 2) range = String(Math.max(...gasSamples) - Math.min(...gasSamples));
  $('#diag-range').textContent = range;

  if (t && t.rssi != null) {
    $('#diag-rssi').textContent = String(t.rssi);
    const quality = t.rssi >= -60 ? 'Kuat' : t.rssi >= -72 ? 'Sedang' : 'Lemah';
    $('#diag-rssi-label').textContent = `dBm · ${quality}`;
  } else {
    $('#diag-rssi').textContent = '—';
    $('#diag-rssi-label').textContent = 'belum ada data';
  }
  if (!t) setTag($('#diag-badge'), 'Menunggu');
  else if (online) setTag($('#diag-badge'), 'Normal', 'mint');
  else setTag($('#diag-badge'), 'Terputus', 'amber');
}

/* ---------- Render: info ---------- */
function renderInfoPage() {
  const t = state?.telemetry;
  const name = session?.name || '—';
  $('#profile-avatar').textContent = name.slice(0, 1).toUpperCase();
  $('#team-panel').hidden = state.demo || name !== 'operator';
  $('#profile-name').textContent = name;
  $('#profile-role').textContent = isOperator() ? 'Operator' : 'Pemantau';
  $('#profile-device').textContent = `Perangkat: ${state?.device?.id || meta?.deviceId || '—'} · ${meta?.location || state?.device?.location || 'Rumah Idaman'}`;
  $('#info-page-gas-margin').textContent = t ? `+${t.gasMargin} ADC` : '—';
  $('#info-page-flame').textContent = t
    ? (t.flameEnabled ? `ADC < ${t.flameThreshold}` : 'otomatis saat KY-026 terpasang')
    : '—';
  $$('[data-set-theme]').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.setTheme === currentTheme()));
  const sw = $('#sound-toggle-info');
  if (sw) sw.setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
}

/* ---------- Render: riwayat ---------- */
function inTimeRange(iso, range) {
  if (range === 'all') return true;
  const t = Date.parse(iso);
  const now = state ? Date.parse(state.time) : Date.now();
  if (range === 'today') return wibDay(t) === wibDay(now);
  if (range === '7d') return now - t <= 7 * 86_400_000;
  return true;
}

function filteredEvents() {
  const events = state?.events || [];
  const query = historySearch.trim().toLowerCase();
  return events.filter((ev) => {
    if (historyFilter !== 'all' && ev.type !== historyFilter) return false;
    if (!inTimeRange(ev.at, historyTime)) return false;
    if (query) {
      const hay = `${ev.title} ${ev.detail || ''} ${formatDateTime(ev.at)}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

function incidentTitle(causes) {
  const hasGas = causes.includes('gas');
  const hasApi = causes.includes('api');
  if (hasGas && hasApi) return 'Gas dan api terdeteksi';
  if (hasApi) return 'Api terdeteksi';
  if (hasGas) return 'Gas terdeteksi';
  return 'Insiden bahaya';
}

function incidentDuration(inc) {
  if (inc.endedAt) return inc.durationMs || Math.max(0, Date.parse(inc.endedAt) - Date.parse(inc.startedAt));
  return Math.max(0, Date.parse(state?.time || new Date().toISOString()) - Date.parse(inc.startedAt));
}

function mergedIncidents() {
  if (!Array.isArray(allIncidents)) return state?.incidents || [];
  const map = new Map(allIncidents.map((i) => [i.id, i]));
  for (const inc of state?.incidents || []) map.set(inc.id, inc);
  return [...map.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

async function loadAllIncidents() {
  if (allIncidentsLoading) return allIncidentsLoading;
  allIncidentsLoading = api('/api/incidents?limit=500')
    .then((res) => {
      allIncidents = Array.isArray(res.incidents) ? res.incidents : [];
      return allIncidents;
    })
    .catch(() => allIncidents)
    .finally(() => {
      allIncidentsLoading = null;
    });
  const result = await allIncidentsLoading;
  if (activeTab === 'riwayat') renderHistory();
  return result;
}

function incidentCardHtml(inc) {
  const active = !inc.endedAt;
  const causes = inc.causes || [];
  const tags = [];
  tags.push(`<span class="tag ${active ? 'tag-coral' : 'tag-mint'}">${active ? 'Berlangsung' : 'Selesai'}</span>`);
  if (causes.includes('gas')) tags.push('<span class="tag tag-sky">Gas</span>');
  if (causes.includes('api')) tags.push('<span class="tag tag-coral">Api</span>');
  if (inc.recovered) tags.push('<span class="tag tag-amber">Diterima setelah pemicu hilang</span>');
  else if (inc.source === 'offline') tags.push('<span class="tag tag-amber">Sinkron offline</span>');
  if (inc.buzzerLatched && !inc.acknowledgedAt) tags.push('<span class="tag tag-amber">Buzzer belum diakui</span>');
  if (inc.mutedDuring) tags.push('<span class="tag tag-amber">Buzzer dimatikan</span>');
  if (inc.closedByReboot) tags.push('<span class="tag tag-amber">Perangkat restart</span>');
  const subParts = [formatDurationMs(incidentDuration(inc))];
  if (inc.peakGasDelta > 0) subParts.push(`puncak gas +${inc.peakGasDelta} ADC`);
  if (causes.includes('api')) subParts.push(`api terendah ${inc.minApi} ADC`);
  if(inc.recovered)subParts.splice(0,subParts.length,"Waktu penerimaan · durasi dan puncak tidak tersedia");
  return `<button type="button" class="incident-card${active ? ' is-active' : ''}" data-incident-id="${esc(inc.id)}"><span class="date-block"><strong>${esc(formatDayNum(inc.startedAt))}</strong><small>${esc(formatMonthShort(inc.startedAt))}</small></span><span class="incident-info"><span class="incident-title">${esc(incidentTitle(causes))}</span><span class="incident-sub">${esc(subParts.join(' · '))}</span><span class="incident-tags">${tags.join('')}</span></span><time class="incident-time">${esc(formatTimeShort(inc.startedAt))}</time><svg class="incident-chevron"><use href="#i-chevron-right"/></svg></button>`;
}

function renderHistory() {
  const events = state?.events || [];
  const incidents = mergedIncidents();
  const countEvents = $('#count-events');
  const countIncidents = $('#count-incidents');
  if (countEvents) countEvents.textContent = String(events.length);
  if (countIncidents) countIncidents.textContent = String(allIncidents ? incidents.length : (state?.summary?.totalIncidents ?? incidents.length));

  $$('#history-tabs [data-history-view]').forEach((btn) => {
    const on = btn.dataset.historyView === historyView;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('#events-view').hidden = historyView !== 'events';
  $('#incidents-view').hidden = historyView !== 'incidents';
  $$('#history-filters [data-filter]').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.filter === historyFilter));

  const timeSelect = $('#history-time');
  if (timeSelect.value !== historyTime) timeSelect.value = historyTime;
  const incidentSelect = $('#incident-time');
  if (incidentSelect.value !== incidentTime) incidentSelect.value = incidentTime;

  const list = $('#history-list');
  if (historyView === 'events') {
    const items = filteredEvents();
    if (!items.length) {
      list.innerHTML = `<div class="empty-state"><span class="eyebrow-ico tone-sky"><svg><use href="#i-history"/></svg></span><strong>Belum ada kejadian yang cocok</strong><span>Ubah kata pencarian atau filter untuk melihat kejadian lain.</span></div>`;
    } else {
      list.innerHTML = items.map(historyCardHtml).join('');
    }
  }

  const incList = $('#incident-list');
  if (historyView === 'incidents') {
    if (!Array.isArray(allIncidents)) loadAllIncidents();
    const items = incidents.filter((inc) => inTimeRange(inc.startedAt, incidentTime));
    if (!items.length) {
      incList.innerHTML = `<div class="empty-state"><span class="eyebrow-ico tone-mint"><svg><use href="#i-shield"/></svg></span><strong>Belum ada insiden</strong><span>Insiden tercatat otomatis saat gas atau api terdeteksi.</span></div>`;
    } else {
      incList.innerHTML = items.map(incidentCardHtml).join('');
    }
  }
}

/* ---------- Render: semua ---------- */
function renderAll() {
  if (!state) return;
  renderConnection();
  renderHero();
  renderNotice();
  renderOnboard();
  renderSummary();
  renderMonitorWifi();
  renderSensors();
  renderValve();
  renderDemo();
  renderRecentEvents();
  renderShortcuts();
  renderFAB();
  if (sheetKind === 'quick') {
    const valve = $('#sheet [data-cmd^="valve_"]');
    const action = quickActions().find(a => a.cmd?.startsWith('valve_'));
    if (action && (!valve || valve.dataset.cmd !== action.cmd || valve.disabled !== action.disabled ||
        valve.querySelector('small').textContent !== action.sub)) renderSheet();
  }
  renderHistory();
  renderDevice();
  renderInfoPage();
  renderNotifBadge();
  if (activeTab === 'monitor') renderChart();
  updateAges();
}

function updateAges() {
  if (!state) return;
  const age = lastReceivedLocal != null ? Date.now() - lastReceivedLocal : null;
  const updated = age == null ? 'menunggu data' : `diperbarui ${ageText(age)}`;
  const heroUpdated = $('#hero-updated');
  if (heroUpdated) heroUpdated.textContent = updated;
  const summarySub = $('#summary-sub');
  if (summarySub) {
    summarySub.textContent = state.telemetry
      ? `Data masuk ${ageText(age)} · kirim tiap ±${(state.telemetry.cfg?.[13]??1000)/1000} dtk`
      : 'Menunggu data perangkat';
  }
  const infoLast = $('#info-last');
  if (infoLast) {
    infoLast.textContent = age != null && state.telemetry?.receivedAt
      ? `${ageText(age)} · ${formatTime(state.telemetry.receivedAt)} WIB`
      : '—';
  }
  const diagAge = $('#diag-age');
  if (diagAge) diagAge.textContent = age == null ? '—' : ageText(age).replace(' lalu', '');
}

/* ---------- Aksi perintah ---------- */
async function sendCommand(cmd, label) {
  if (actionBusy || !state) return;
  if (cmd === 'valve_open' || cmd === 'valve_close') {
    const open = cmd === 'valve_open';
    const reason = valveBlock(open);
    if (reason) return toast(reason, 'error');
    if (open && !state.demo) {
      const warning = state.telemetry.flameEnabled && state.telemetry.api === 4095
        ? 'Sensor api terbaca 4095 ADC. Periksa sensor terlebih dahulu.\n' : '';
      if (!confirm(warning + 'Kirim perintah BUKA? Gas dapat mengalir. Lanjutkan hanya setelah kondisi di lokasi dan fungsi katup diperiksa. Posisi katup tidak diukur.')) return;
      const changed = valveBlock(true);
      if (changed) return toast(changed, 'error');
    }
  }
  if(cmd==='calibrate'&&!confirm('Pastikan udara bersih, tanpa paparan gas atau asap. Simpan baseline baru?'))return;
  if (state.command?.pending) {
    toast('Masih ada perintah yang menunggu konfirmasi perangkat.', 'info');
    return;
  }
  actionBusy = true;
  renderAll();
  try {
    const res = await api('/api/command', { method: 'POST', body: { cmd } });
    pendingCommand = { id: res.command.id, cmd, label, sentAt: Date.now() };
    state.command = state.command || {};
    state.command.pending = res.command;
    toast(`${label} dikirim… menunggu konfirmasi perangkat.`, 'info');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    actionBusy = false;
    renderAll();
  }
}

async function setDemo(patch) {
  if (actionBusy || !state?.demo) return;
  actionBusy = true;
  renderAll();
  try {
    const current = state.demoScenario || { gas: false, api: false };
    await api('/api/demo/scenario', {
      method: 'POST',
      body: { gas: current.gas, api: current.api, ...patch },
    });
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    actionBusy = false;
    renderAll();
  }
}

function canWifiSetup() {
  const t = state?.telemetry;
  const pending = state.command?.pending;
  return Boolean(
    isOperator() && state && !state.demo && state.device?.online && t && !t.pendingAlarm && !t.bahaya && !pending && !actionBusy,
  );
}

function goWifiGuide() {
  switchTab('perangkat');
  setTimeout(() => {
    const card = $('#wifi-card');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 80);
}

function scrollToEl(selector) {
  const el = $(selector);
  if (el) el.scrollIntoView({ behavior: reduceMotion.matches || document.documentElement.classList.contains('calm') ? 'instant' : 'smooth', block: 'start' });
}

/* ---------- Sheet ---------- */
function openSheet(kind, payload = null) {
  lastFocused = document.activeElement;
  sheetKind = kind;
  sheetPayload = payload;
  renderSheet();
  sheetBackdrop.hidden = false;
  document.body.classList.add('sheet-open');
  const first = sheetEl.querySelector('button, [href], input');
  if (first) first.focus();
}

function closeSheet() {
  if (sheetBackdrop.hidden) return;
  sheetBackdrop.hidden = true;
  document.body.classList.remove('sheet-open');
  sheetKind = null;
  sheetPayload = null;
  if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
  lastFocused = null;
}

function quickActions() {
  const t = state?.telemetry;
  const online = !!state?.device?.online;
  const kind = statusKind();
  const pending = state.command?.pending;
  const busy = actionBusy || !!pending;
  const op = isOperator();
  const out = [];

  out.push({
    action: 'cmd',
    cmd: kind === 'danger-muted' ? 'unmute' : 'mute',
    label: kind === 'danger-muted' ? 'Nyalakan Buzzer' : 'Matikan Buzzer',
    icon: kind === 'danger-muted' ? 'i-bell' : 'i-bell-off',
    tone: 'tone-mint',
    sub: kind === 'danger-muted'
      ? 'Buzzer akan berbunyi lagi selama bahaya'
      : kind === 'danger'
        ? 'Hentikan suara untuk kejadian ini'
        : 'Buzzer tidak sedang berbunyi',
    disabled: !(op && online && (kind === 'danger' || kind === 'danger-muted') && !busy),
  });

  const wantOpen = !!t?.valveTutup;
  out.push({
    action: 'cmd',
    cmd: wantOpen ? 'valve_open' : 'valve_close',
    label: wantOpen ? 'Buka katup gas' : 'Tutup katup gas',
    icon: 'i-valve',
    tone: 'tone-amber',
    sub: valveBlock(wantOpen) || 'Perintah relay · Posisi fisik tidak diukur',
    disabled: !!valveBlock(wantOpen),
  });

  out.push({
    action: 'cmd',
    cmd: 'buzzer_test',
    label: 'Tes buzzer',
    icon: 'i-bell',
    tone: 'tone-sky',
    sub: !online ? 'Perangkat terputus' : t?.bahaya ? 'Tidak tersedia saat bahaya' : 'Bunyi tititititi cepat 1,5 detik',
    disabled: !(op && online && t && !busy && !t.bahaya),
  });

  out.push({
    action: 'cmd',
    cmd: 'calibrate',
    label: 'Kalibrasi sensor gas',
    icon: 'i-refresh',
    tone: 'tone-blue',
    sub: !t?.gasEnabled
      ? 'Sensor gas nonaktif'
      : t?.warmup
        ? 'Tunggu pemanasan selesai'
        : t?.bahaya
          ? 'Tidak tersedia saat bahaya'
          : 'Atur ulang baseline saat udara bersih',
    disabled: !(op && online && t && t.gasEnabled && !t.warmup && !t.pendingAlarm && !t.bahaya && !busy),
  });

  out.push({
    action: 'wifi',
    label: 'Atur Wi-Fi ESP32',
    icon: 'i-wifi',
    tone: 'tone-amber',
    sub: state?.demo ? 'Mode demo memakai jaringan lokal' : !online ? 'Lihat langkah koneksi Wi-Fi' : 'Buka hotspot LPG-Guard-Setup',
    disabled: false,
  });

  return out;
}

function renderSheet() {
  if (!sheetKind) return;
  let html = '<div class="sheet-handle" aria-hidden="true"></div>';

  if (sheetKind === 'quick') {
    const actions = quickActions();
    const pending = state?.command?.pending;
    let note = 'Kontrol cepat untuk operator.';
    if (!isOperator()) note = 'Mode lihat saja. Masuk sebagai operator untuk mengontrol perangkat.';
    else if (pending) note = 'Menunggu konfirmasi perangkat…';
    else if (!state?.device?.online) note = 'Perangkat terputus. Kontrol dinonaktifkan sampai ESP32 terhubung kembali.';
    html += `<div class="sheet-head"><div><h2 class="sheet-title" id="sheet-title">Kontrol cepat</h2><p class="sheet-sub">Aksi utama perangkat LPG Guard.</p></div><button type="button" class="sheet-close" data-sheet-close aria-label="Tutup"><svg><use href="#i-x"/></svg></button></div>`;
    for (const a of actions) {
      const attrs = a.action === 'cmd'
        ? `data-sheet-action="cmd" data-cmd="${a.cmd}" data-label="${esc(a.label)}"`
        : 'data-sheet-action="wifi"';
      html += `<button type="button" class="sheet-action" ${attrs} ${a.disabled ? 'disabled' : ''}><span class="shortcut-ico ${a.tone}"><svg><use href="#${a.icon}"/></svg></span><span class="sheet-action-text"><strong>${esc(a.label)}</strong><small>${esc(a.sub)}</small></span></button>`;
    }
    const dots = PALETTES.map((p) => `<button type="button" class="palette-dot ${p.id === palette ? 'is-active' : ''}" data-set-palette="${p.id}" aria-label="Palet ${p.name}" title="${p.name}"><span class="swatch-${p.id}"></span></button>`).join('');
    html += `<div class="sheet-palette"><span class="control-label">Palet warna</span><div class="palette-dots">${dots}</div></div>`;
    html += `<p class="sheet-note">${esc(note)}</p>`;
  } else if (sheetKind === 'wifi') {
    const t = state?.telemetry;
    const current = t?.ssid ? `${esc(t.ssid)}${t.rssi != null ? ` · ${t.rssi} dBm` : ''}` : 'belum terhubung';
    html += `<div class="sheet-head"><div><h2 class="sheet-title" id="sheet-title">Ganti Wi-Fi ESP32?</h2><p class="sheet-sub">Saat ini: <strong>${current}</strong>. ESP32 akan offline sementara lalu membuka hotspot pengaturan.</p></div><button type="button" class="sheet-close" data-sheet-close aria-label="Tutup"><svg><use href="#i-x"/></svg></button></div>`;
    html += `<ol class="sheet-steps">
      <li><span class="step-num">1</span><div>Setelah dikonfirmasi, ESP32 membuka hotspot <span class="code-inline">LPG-Guard-Setup</span> (sandi hotspot tampil di Serial Monitor dengan kirim <span class="code-inline">?</span>) selama 5 menit.</div></li>
      <li><span class="step-num">2</span><div>Sambungkan HP ke hotspot itu dengan sandi tersebut—halaman setup biasanya terbuka otomatis di <span class="code-inline">http://lpg.guard</span> (cadangan <span class="code-inline">192.168.4.1</span>). Jika HP memakai data seluler, matikan sementara agar halaman terbuka.</div></li>
      <li><span class="step-num">3</span><div>Pilih Wi-Fi rumah / <strong>hotspot HP 2,4 GHz</strong>, masukkan sandi Wi-Fi, dan tempel <span class="code-inline">KUNCI_ALAT</span> dari Render.</div></li>
      <li><span class="step-num">4</span><div>Biarkan alamat server <span class="code-inline">https://lpg-guard.onrender.com</span> (atau alamat yang sudah terpasang di perangkat). Lalu simpan.</div></li>
      <li><span class="step-num">5</span><div>ESP32 restart otomatis dan kembali online di dashboard. Wi-Fi lama otomatis disimpan sebagai cadangan.</div></li>
    </ol>
    <p class="sheet-note">Tidak bisa dibuka saat bahaya/alarm aktif. Jika Wi-Fi utama gagal, ESP32 mencoba Wi-Fi cadangan lalu membuka hotspot lagi saat dinyalakan atau setelah kunci ditolak server.</p>
    <div class="sheet-buttons"><button type="button" class="btn btn-ghost" data-sheet-close>Batal</button><button type="button" class="btn btn-accent" data-sheet-action="confirm_wifi">Mulai mode setup</button></div>`;
  } else if (sheetKind === 'notifications') {
    const events = (state?.events || []).slice(0, 14);
    html += `<div class="sheet-head"><div><h2 class="sheet-title" id="sheet-title">Notifikasi</h2><p class="sheet-sub">Update terbaru dari rumah &amp; perangkat.</p></div><button type="button" class="sheet-close" data-sheet-close aria-label="Tutup"><svg><use href="#i-x"/></svg></button></div>`;
    html += '<button type="button" class="btn btn-ghost btn-block" data-sheet-action="push-settings">Atur notifikasi HP</button>';
    if (!events.length) {
      html += `<div class="empty-state"><span class="eyebrow-ico tone-sky"><svg><use href="#i-bell"/></svg></span><strong>Belum ada notifikasi</strong><span>Kejadian penting seperti alarm, buzzer dimatikan, dan perubahan katup akan muncul di sini.</span></div>`;
    } else {
      html += `<div class="sheet-notif-list">${events.map((ev) => `<div class="sheet-notif-item"><span class="event-ico tone-${eventTone(ev.level)}"><svg><use href="#${eventIcon(ev)}"/></svg></span><div><div class="event-title">${esc(ev.title)}</div>${ev.detail ? `<p class="event-detail">${esc(ev.detail)}</p>` : ''}</div><time class="event-time" datetime="${esc(ev.at)}">${esc(formatTime(ev.at))}</time></div>`).join('')}</div>`;
    }
    html += `<div class="sheet-buttons"><button type="button" class="btn btn-ghost" data-sheet-action="share"><svg><use href="#i-share"/></svg><span>Bagikan status</span></button><button type="button" class="btn btn-accent" data-sheet-action="history">Semua riwayat</button></div>`;
  } else if (sheetKind === 'incident') {
    const inc = mergedIncidents().find((i) => i.id === sheetPayload);
    if (!inc) {
      html += `<div class="sheet-head"><div><h2 class="sheet-title" id="sheet-title">Insiden tidak ditemukan</h2></div><button type="button" class="sheet-close" data-sheet-close aria-label="Tutup"><svg><use href="#i-x"/></svg></button></div>`;
    } else {
      const active = !inc.endedAt;
      const causes = inc.causes || [];
      const rows = [
        ['ID insiden', inc.id || '-'],
        ['Perangkat', inc.deviceId || state.device?.id || '-'],
        ['Mulai (WIB)', formatDateTime(inc.startedAt)],
        ['Selesai (WIB)', inc.endedAt ? formatDateTime(inc.endedAt) : 'Masih berlangsung'],
        ['Durasi', inc.recovered ? 'Tidak tersedia (sinkron offline)' : formatDurationMs(incidentDuration(inc))],
        ['Pemicu', causes.map((c) => (c === 'gas' ? 'Gas' : 'Api')).join(' + ') || '-'],
        ['Gas terdeteksi', inc.gasDetected || causes.includes('gas') ? 'Ya' : 'Tidak'],
        ['Api terdeteksi', inc.apiDetected || causes.includes('api') ? 'Ya' : 'Tidak'],
        ['Puncak gas', inc.recovered ? 'Tidak tersedia' : `${inc.peakGas} ADC (+${inc.peakGasDelta} dari baseline)`],
        ['Api terendah', inc.recovered ? 'Tidak tersedia' : `${inc.minApi} ADC`],
        ['Buzzer', inc.buzzerLatched && !inc.acknowledgedAt ? 'Terkunci, menunggu pengakuan' : inc.mutedDuring ? 'Dimatikan' : inc.acknowledgedAt ? 'Diakui' : 'Aktif'],
        ['Diakui / dimatikan', inc.acknowledgedAt ? `${formatDateTime(inc.acknowledgedAt)}${inc.acknowledgedBy ? ` · ${inc.acknowledgedBy}` : ''}` : inc.buzzerLatched ? 'Belum diakui' : '-'],
        ['Perintah katup', inc.valveClosed ? 'Tutup' : 'Tidak tercatat'],
        ['Sumber', inc.source === 'offline' ? (inc.estimatedTime || inc.recovered ? 'Antrean offline (waktu perkiraan)' : 'Antrean offline (waktu perangkat)') : 'Sensor perangkat'],
      ];
      if (inc.closedByReboot) rows.push(['Catatan', 'Ditutup karena perangkat restart']);
      html += `<div class="sheet-head"><div><h2 class="sheet-title" id="sheet-title">${esc(incidentTitle(causes))}</h2><p class="sheet-sub">${esc(state.device.location || 'Rumah Idaman')} · ${esc(inc.id)}</p></div><button type="button" class="sheet-close" data-sheet-close aria-label="Tutup"><svg><use href="#i-x"/></svg></button></div>`;
      html += `<div class="sheet-info-list">${rows.map(([k, v]) => `<div class="sheet-info-row"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join('')}</div>`;
      html += `<p class="sheet-note">${active ? 'Insiden masih berlangsung. Data di atas diperbarui otomatis. Catatan: perintah relay bukan umpan balik posisi mekanis katup.' : inc.buzzerLatched && !inc.acknowledgedAt ? 'Sensor sudah aman, tetapi buzzer masih terkunci menunggu pengakuan operator. Perintah tutup tetap aktif sampai operator meminta buka.' : 'Sensor sudah pulih dan insiden tersimpan. Pada firmware 2.4, operator perlu meminta buka kembali.'}</p>`;
      html += '<div class="sheet-buttons"><button type="button" class="btn btn-ghost" data-sheet-close>Tutup</button></div>';
    }
  }

  sheetEl.innerHTML = html;
}

function handleSheetClick(event) {
  if (event.target === sheetBackdrop) {
    closeSheet();
    return;
  }
  if (event.target.closest('[data-sheet-close]')) {
    closeSheet();
    return;
  }
  const btn = event.target.closest('[data-sheet-action]');
  if (!btn) return;
  const action = btn.dataset.sheetAction;
  if (action === 'push-settings') {
    closeSheet();
    switchTab('info');
    const card = $('#push-card');
    card.tabIndex = -1;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ behavior:'instant', block:'start' });
  } else if (action === 'cmd') {
    const cmd = btn.dataset.cmd;
    const label = btn.dataset.label || CMD_LABELS[cmd] || cmd;
    closeSheet();
    sendCommand(cmd, label);
  } else if (action === 'wifi') {
    if (canWifiSetup()) {
      openSheet('wifi');
    } else {
      closeSheet();
      goWifiGuide();
    }
  } else if (action === 'confirm_wifi') {
    closeSheet();
    sendCommand('wifi_setup', 'Mode atur Wi-Fi');
  } else if (action === 'share') {
    closeSheet();
    shareStatus();
  } else if (action === 'history') {
    closeSheet();
    historyView = 'events';
    switchTab('riwayat');
  }
}

/* ---------- Navigasi ---------- */
function positionDockGlider(immediate = false) {
  const dock = $('#dock');
  const glider = $('#dock-glider');
  if (!dock || !glider) return;
  if (!dock.offsetWidth) {
    glider.classList.remove('is-ready');
    return;
  }
  const active = dock.querySelector('.dock-item.is-active');
  if (!active) return;
  const w = active.offsetWidth;
  const h = active.offsetHeight;
  const size = Math.min(52, w, h);
  const x = active.offsetLeft + (w - size) / 2;
  const y = active.offsetTop + (h - size) / 2;
  if (immediate) glider.style.transition = 'none';
  glider.style.width = `${size}px`;
  glider.style.height = `${size}px`;
  glider.style.transform = `translate(${x}px, ${y}px)`;
  if (immediate) {
    void glider.offsetWidth;
    glider.style.transition = '';
    requestAnimationFrame(() => glider.classList.add('is-ready'));
  } else {
    glider.classList.add('is-ready');
  }
}

function switchTab(tab) {
  if (tab !== 'info') clearTeamSecret();
  if (!TABS.includes(tab)) return;
  activeTab = tab;
  $$('.rail-item, .dock-item').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.tab === tab));
  $$('.page').forEach((page) => {
    const on = page.dataset.page === tab;
    page.hidden = !on;
    page.classList.toggle('is-active', on);
  });
  requestAnimationFrame(() => positionDockGlider());
  if (tab === 'riwayat') {
    renderHistory();
    if (historyView === 'incidents') loadAllIncidents();
  }
  if (tab === 'perangkat') renderDevice();
  if (tab === 'info') {
    renderInfoPage();
    refreshPushUI();
  }
  if (tab === 'monitor') requestAnimationFrame(() => renderChart());
  window.scrollTo({ top: 0, behavior: 'auto' });
}

/* ---------- Export CSV ---------- */
function downloadFile(filename, text) {
  const blob = new Blob([`\uFEFF${text}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function timestampSlug() {
  const d = new Date(Date.now() + 7 * 3600_000);
  return d.toISOString().slice(0, 16).replace(/[-:T]/g, '');
}

function exportEvents() {
  const events = state?.events || [];
  if (!events.length) {
    toast('Belum ada kejadian untuk diekspor.', 'info');
    return;
  }
  const rows = ['waktu_wib,jenis,level,judul,detail'];
  for (const ev of events.slice().reverse()) {
    rows.push([wibDateTime(ev.at), ev.type, ev.level, ev.title, ev.detail || ''].map(csvCell).join(','));
  }
  downloadFile(`lpg-guard-kejadian-${timestampSlug()}.csv`, rows.join('\r\n'));
  toast(`Riwayat kejadian diunduh (${events.length} baris).`, 'success');
}

async function exportIncidents() {
  await loadAllIncidents();
  const incidents = mergedIncidents();
  if (!incidents.length) {
    toast('Belum ada insiden untuk diekspor.', 'info');
    return;
  }
  const rows = ['id,device_id,mulai_wib,selesai_wib,durasi_dtk,status,pemicu,gas_terdeteksi,api_terdeteksi,puncak_gas_adc,puncak_delta_adc,api_terendah_adc,buzzer_dimatikan,buzzer_terkunci,diakui_wib,diakui_oleh,sumber,perintah_tutup_katup,restart'];
  for (const inc of incidents.slice().reverse()) {
    const dur = inc.recovered ? '' : Math.round(incidentDuration(inc) / 1000);
    rows.push([
      inc.id,
      inc.deviceId || state?.device?.id || '',
      wibDateTime(inc.startedAt),
      inc.endedAt ? wibDateTime(inc.endedAt) : 'berlangsung',
      dur,
      inc.endedAt ? 'selesai' : 'aktif',
      (inc.causes || []).join('+'),
      inc.gasDetected || (inc.causes || []).includes('gas') ? 'ya' : 'tidak',
      inc.apiDetected || (inc.causes || []).includes('api') ? 'ya' : 'tidak',
      inc.recovered ? '' : inc.peakGas,
      inc.recovered ? '' : inc.peakGasDelta,
      inc.recovered ? '' : inc.minApi,
      inc.mutedDuring ? 'ya' : 'tidak',
      inc.buzzerLatched && !inc.acknowledgedAt ? 'ya' : 'tidak',
      inc.acknowledgedAt ? wibDateTime(inc.acknowledgedAt) : '',
      inc.acknowledgedBy || '',
      inc.source === 'offline' ? 'antrean_offline' : inc.recovered ? 'sinkron_offline' : 'sensor',
      inc.valveClosed ? 'ya' : 'tidak',
      inc.closedByReboot ? 'ya' : 'tidak',
    ].map(csvCell).join(','));
  }
  downloadFile(`lpg-guard-insiden-${timestampSlug()}.csv`, rows.join('\r\n'));
  toast(`Riwayat insiden diunduh (${incidents.length} baris).`, 'success');
}

function exportSamples() {
  if (!samples.length) {
    toast('Belum ada sampel sensor untuk diekspor.', 'info');
    return;
  }
  const rows = ['waktu_wib,gas_adc,delta_gas_adc,baseline_gas_adc,api_adc,bahaya'];
  for (const p of samples) {
    rows.push([
      wibDateTime(p.at),
      p.gas,
      p.gasDelta,
      p.gasBaseline,
      p.api,
      p.bahaya ? 'ya' : 'tidak',
    ].map(csvCell).join(','));
  }
  downloadFile(`lpg-guard-sampel-${timestampSlug()}.csv`, rows.join('\r\n'));
  toast(`Sampel sensor diunduh (${samples.length} baris).`, 'success');
}

/* ---------- FAB & shortcut handler ---------- */
function handleFab() {
  if (!state) return;
  if (actionBusy || state.command?.pending) {
    toast('Menunggu perintah sebelumnya selesai.', 'info');
    return;
  }
  if (!isOperator()) {
    openSheet('quick');
    return;
  }
  const kind = statusKind();
  if (kind === 'danger') {
    sendCommand('mute', 'Matikan buzzer');
  } else if (kind === 'danger-muted') {
    sendCommand('unmute', 'Nyalakan buzzer');
  } else {
    openSheet('quick');
  }
}

function handleShortcut(action) {
  if (action === 'chart') {
    if (activeTab !== 'monitor') switchTab('monitor');
    setTimeout(() => scrollToEl('#chart-card'), 60);
  } else if (action === 'history') {
    switchTab('riwayat');
  } else if (action === 'device') {
    switchTab('perangkat');
  } else if (action === 'tests') {
    sendCommand('buzzer_test', 'Tes buzzer');
  } else if (action === 'test') {
    sendCommand('buzzer_test', 'Tes buzzer');
  } else if (action === 'wifi') {
    if (canWifiSetup()) openSheet('wifi');
    else goWifiGuide();
  }
}

/* ---------- Event listener ---------- */
loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearLoginError();
  const username = usernameInput.value.trim().toLowerCase();
  const password = passwordInput.value;
  if (!username || !password) {
    showLoginError('Isi nama pengguna dan kata sandi.');
    return;
  }
  loginSubmit.disabled = true;
  loginSubmit.classList.add('is-loading');
  loginSubmit.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>Memeriksa…</span>';
  try {
    const res = await api('/api/login', { method: 'POST', body: { username, password } });
    session = res.user;
    passwordInput.value = '';
    await enterApp();
  } catch (err) {
    showLoginError(err.message);
  } finally {
    loginSubmit.disabled = false;
    loginSubmit.classList.remove('is-loading');
    loginSubmit.innerHTML = DEFAULT_SUBMIT_HTML;
  }
});

$$('[data-login-role]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const role = btn.dataset.loginRole;
    usernameInput.value = role;
    syncLoginRole(role);
    clearLoginError();
    if (meta?.demo) {
      passwordInput.value = `${role}-demo`;
      passwordInput.focus();
    } else {
      passwordInput.focus();
    }
  });
});

usernameInput.addEventListener('input', () => {
  syncLoginRole(usernameInput.value);
  clearLoginError();
});

$('#toggle-password').addEventListener('click', () => {
  setPasswordVisible(passwordInput.type === 'password');
});

passwordInput.addEventListener('keydown', (event) => {
  const caps = $('#caps-hint');
  if (!caps) return;
  if (typeof event.getModifierState === 'function') caps.hidden = !event.getModifierState('CapsLock');
});
passwordInput.addEventListener('keyup', (event) => {
  const caps = $('#caps-hint');
  if (!caps) return;
  if (typeof event.getModifierState === 'function') caps.hidden = !event.getModifierState('CapsLock');
});
passwordInput.addEventListener('blur', () => {
  const caps = $('#caps-hint');
  if (caps) caps.hidden = true;
});

loginDemo.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-demo-user]');
  if (!btn) return;
  usernameInput.value = btn.dataset.demoUser;
  passwordInput.value = btn.dataset.demoPass;
  syncLoginRole(btn.dataset.demoUser);
  setPasswordVisible(false);
  clearLoginError();
  passwordInput.focus();
});

$$('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

$$('[data-fab]').forEach((btn) => btn.addEventListener('click', handleFab));

$$('[data-theme-toggle]').forEach((btn) => {
  btn.addEventListener('click', () => applyTheme(currentTheme() === 'day' ? 'night' : 'day'));
});

$$('[data-set-theme]').forEach((btn) => {
  btn.addEventListener('click', () => applyTheme(btn.dataset.setTheme));
});

$$('[data-notif-toggle]').forEach((btn) => {
  btn.addEventListener('click', openNotifications);
});

document.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-set-palette]');
  if (!btn) return;
  applyPalette(btn.dataset.setPalette);
});

$('#sound-toggle-info').addEventListener('click', () => setSound(!soundEnabled, true));
$('#push-enable-btn').addEventListener('click', enablePush);
$('#push-disable-btn').addEventListener('click', disablePush);
$('#push-test-btn').addEventListener('click', testPush);

$('#hero-action-btn').addEventListener('click', () => {
  const btn = $('#hero-action-btn');
  const cmd = btn.dataset.cmd;
  if (!cmd) return;
  sendCommand(cmd, cmd === 'mute' ? 'Matikan buzzer' : 'Nyalakan buzzer');
});

$('#notice-action').addEventListener('click', () => {
  if (!noticeAction) return;
  if (noticeAction.type === 'valve_open') sendCommand('valve_open', 'Buka katup');
  else if (noticeAction.type === 'wifi_guide') goWifiGuide();
});

$('#valve-btn').addEventListener('click', () => {
  const btn = $('#valve-btn');
  const cmd = btn.dataset.cmd;
  if (cmd === 'valve_open') sendCommand('valve_open', 'Buka katup');
  else if (cmd === 'valve_close') sendCommand('valve_close', 'Tutup katup');
});

$('#test-buzzer-btn').addEventListener('click', () => sendCommand('buzzer_test', 'Tes buzzer'));
$('#calibrate-btn').addEventListener('click', () => sendCommand('calibrate', 'Kalibrasi ulang gas'));

$('#wifi-setup-btn').addEventListener('click', () => {
  if (canWifiSetup()) openSheet('wifi');
});
$('#monitor-wifi-btn').addEventListener('click', handleMonitorWifiClick);

$('#demo-gas').addEventListener('click', () => setDemo({ gas: !(state?.demoScenario?.gas) }));
$('#demo-api').addEventListener('click', () => setDemo({ api: !(state?.demoScenario?.api) }));
$('#demo-reset').addEventListener('click', () => setDemo({ gas: false, api: false }));

$('#see-all-events').addEventListener('click', () => switchTab('riwayat'));

$('#shortcut-row').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-shortcut]');
  if (!btn || btn.disabled) return;
  const action = btn.dataset.shortcut;
  if (action === 'mute' || action === 'valve') {
    const cmd = btn.dataset.cmd;
    const label = btn.dataset.label || CMD_LABELS[cmd];
    if (cmd) sendCommand(cmd, label);
  } else if (action === 'test') {
    sendCommand('buzzer_test', 'Tes buzzer');
  } else {
    handleShortcut(action);
  }
});

$('#chart-metric').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-metric]');
  if (!btn) return;
  chartMetric = btn.dataset.metric;
  syncChartControls();
  renderChart();
});

$('#chart-range').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-range]');
  if (!btn) return;
  chartRange = btn.dataset.range;
  syncChartControls();
  if (RANGE_MS[chartRange] > SAMPLE_WINDOW_MS) loadRangeSamples();
  else {
    rangeSamples = null;
    renderChart();
  }
});

chartSvg.addEventListener('pointermove', handleChartPointer);
chartSvg.addEventListener('pointerdown', handleChartPointer);
chartSvg.addEventListener('pointerleave', () => {
  chartTooltip.hidden = true;
});

// Riwayat
$('#history-tabs').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-history-view]');
  if (!btn) return;
  historyView = btn.dataset.historyView;
  renderHistory();
  if (historyView === 'incidents') loadAllIncidents();
});

$('#history-filters').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-filter]');
  if (!btn) return;
  historyFilter = btn.dataset.filter;
  renderHistory();
});

$('#history-search').addEventListener('input', (event) => {
  historySearch = event.target.value;
  renderHistory();
});

$('#history-time').addEventListener('change', (event) => {
  historyTime = event.target.value;
  renderHistory();
});

$('#incident-time').addEventListener('change', (event) => {
  incidentTime = event.target.value;
  renderHistory();
});

$('#history-list').addEventListener('click', () => {});
$('#incident-list').addEventListener('click', (event) => {
  const card = event.target.closest('[data-incident-id]');
  if (!card) return;
  openSheet('incident', card.dataset.incidentId);
});

$('#export-events-btn').addEventListener('click', exportEvents);
$('#export-incidents-btn').addEventListener('click', exportIncidents);
$('#export-events-info').addEventListener('click', exportEvents);
$('#export-incidents-info').addEventListener('click', exportIncidents);
$('#export-samples-info').addEventListener('click', exportSamples);

// Sheet
sheetBackdrop.addEventListener('click', handleSheetClick);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !sheetBackdrop.hidden) closeSheet();
});

// Logout
async function logout() {
  try {
    await api('/api/logout', { method: 'POST' });
  } catch {
    // tetap keluar di sisi tampilan
  }
  showLogin();
}
$('#logout-btn-info').addEventListener('click', logout);

// Resize chart
let resizeTimer = null;
window.addEventListener('resize', () => {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    positionDockGlider(true);
    if (heroVisible) {
      resizeHeroCanvas();
      if (reduceMotion.matches) drawHeroParticles(performance.now());
    }
    if (activeTab === 'monitor' && state) renderChart();
  }, 120);
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && session && linkDown) scheduleRecheck();
});

/* ---------- Mulai ---------- */
/* Layout is independent of theme, accent and device configuration. */
function setLayout(layout, save = true) {
  const modern = layout !== 'classic';
  const selected = modern ? 'modern' : 'classic';
  const hero = $('#hero');
  const bar = $('#monitor-bar');
  document.documentElement.dataset.layout = selected;
  $('#scene-settings').hidden = !modern;
  $('#modern-css').disabled = !modern;
  bar.className = modern ? 'panel-bar' : 'hero-top';
  if (modern) hero.before(bar);
  else hero.querySelector('.hero-body').before(bar);

  $$('[data-layout-option]').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.layoutOption === selected)));
  if (save) {
    try {
      localStorage.setItem('lpg.layout', selected);
    } catch {
      toast('Mode aktif untuk sesi ini. Penyimpanan browser tidak tersedia.', 'info');
    }
  }
  if (state) renderSensors();
  requestAnimationFrame(() => {
    positionDockGlider(true);
    if (activeTab === 'monitor' && state) renderChart();
  });
}

$$('[data-layout-option]').forEach(button =>
  button.addEventListener('click', () => setLayout(button.dataset.layoutOption)));
$('#preview-layout').addEventListener('click', () => switchTab('monitor'));

function setScene(name, persist = true) {
  const scene = ['malam','fajar','senja'].includes(name) ? name : 'malam';
  document.documentElement.dataset.scene = scene;
  $$('[data-scene-choice]').forEach(btn =>
    btn.setAttribute('aria-pressed',String(btn.dataset.sceneChoice === scene)));
  if (persist) {
    try { localStorage.setItem('lpg.scene',scene); } catch { /* session only */ }
  }
}
$$('[data-scene-choice]').forEach(btn =>
  btn.addEventListener('click', () => setScene(btn.dataset.sceneChoice)));

function setCalm(on) {
  document.documentElement.classList.toggle('calm',on);
  $('#calm-toggle').setAttribute('aria-pressed',String(on));
}
$('#calm-toggle').addEventListener('click', () => {
  const on = !document.documentElement.classList.contains('calm');
  setCalm(on);
  try { localStorage.setItem('lpg.calm', on ? '1' : '0'); } catch { /* session only */ }
});

async function boot() {
  try {
    setScene(localStorage.getItem('lpg.scene'), false);
    setCalm(localStorage.getItem('lpg.calm') === '1');
  } catch { setScene('malam', false); }
  let savedLayout = 'modern';
  try { savedLayout = localStorage.getItem('lpg.layout'); } catch { /* session only */ }
  setLayout(savedLayout, false);
  soundEnabled = false;
  try {
    soundEnabled = localStorage.getItem('lpg.sound') === '1';
    const savedPalette = localStorage.getItem('lpg.palette');
    if (savedPalette && PALETTES.some((p) => p.id === savedPalette)) palette = savedPalette;
    notifSeen = localStorage.getItem('lpg.notifSeen') || '';
  } catch {
    soundEnabled = false;
  }
  applyTheme(currentTheme());
  applyPalette(palette, false);
  setSound(soundEnabled, false);
  syncChartControls();
  registerGuardWorker();
  try {
    meta = await api('/api/session');
  } catch {
    meta = { demo: false, user: null };
  }
  if (meta.user) {
    session = meta.user;
    await enterApp();
  } else {
    showLogin();
  }
}

boot();
