// Browser APIs only. Both clients consume the same REST and SSE contract.
let guardSession = {},
  guardEvents,
  guardSub;
const guardId = () => crypto.randomUUID();
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Local display preference only, independent of the operating system setting.
function guardMotion(value) {
  try {
    const key = 'lpg-reduce-motion';
    if (value === undefined) return localStorage.getItem(key) === '1';
    localStorage.setItem(key, value ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}
async function guardRequest(path, method = 'GET', data = {}) {
  if (path === '/session' && method === 'DELETE') {
    const key = 'lpg-sub-' + guardSession.deviceId + '-' + guardSession.name;
    const id = localStorage.getItem(key);
    if (id) {
      const status = await guardRequest('/push/subscriptions');
      if (status.subscriptions.some((s) => s.id === id)) data = { subscriptionId: id };
      localStorage.removeItem(key);
    }
  }
  const r = await fetch('/api/v1' + path, {
    method,
    cache: 'no-store',
    headers: { 'content-type': 'application/json', 'x-csrf-token': guardSession.csrf || '' },
    body: method === 'GET' ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(10000),
  });
  const v = await r.json();
  if (!r.ok) throw Object.assign(new Error(v.error || 'Permintaan gagal'), { status: r.status });
  if (path === '/session') {
    guardSession = v;
    if (!v.name && audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = undefined;
    }
  }
  return v;
}
function guardClose() {
  guardEvents?.close();
  guardEvents = null;
}
function guardListen(cb) {
  guardClose();
  const es = (guardEvents = new EventSource('/api/v1/devices/' + guardSession.deviceId + '/stream'));
  for (const key of ['snapshot', 'device.state', 'incident.updated', 'command.updated'])
    es.addEventListener(key, (e) => {
      if (es === guardEvents) {
        cb(key, e.data);
        const incident = JSON.parse(e.data).incident;
        if (incident && incident.activeTriggers.length) {
          const fingerprint = incident.incidentId + ':' + incident.causes.length;
          if (lastSound !== fingerprint) {
            lastSound = fingerprint;
            if (audioCtx?.state === 'running') chime();
          }
        }
      }
    });
  es.onerror = async () => {
    if (es !== guardEvents) return;
    cb('offline', '{}');
    try {
      const u = await guardRequest('/session');
      if (es === guardEvents && (!u.name || es.readyState === 2)) {
        guardClose();
        if (!u.name) cb('logout', '{}');
        else guardListen(cb);
      }
    } catch {}
  };
}
const reg =
  'serviceWorker' in navigator ? navigator.serviceWorker.register('/sw.js').catch(() => null) : null;
let audioCtx, lastSound;
function chime() {
  const ctx = audioCtx;
  for (const [offset, hz] of [[0, 660], [0.19, 880], [0.38, 660]]) {
    const wave = ctx.createOscillator(), gain = ctx.createGain(), at = ctx.currentTime + offset;
    wave.frequency.value = hz;
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(0.09, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
    wave.connect(gain).connect(ctx.destination);
    wave.start(at);
    wave.stop(at + 0.17);
  }
}
async function pushInfo(action) {
  if (action === 'soundOn') {
    audioCtx ??= new AudioContext();
    await audioCtx.resume();
    chime();
  }
  if (action === 'soundOff' && audioCtx) {
    await audioCtx.close();
    audioCtx = undefined;
  }
  if (['email', 'telegram'].includes(action))
    await guardRequest('/notifications/test', 'POST', {channel: action});
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const install = ios && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
  const support = !!(isSecureContext && reg && 'Notification' in window && 'PushManager' in window);
  if (action === 'enable' && support && !install) await Notification.requestPermission();
  const data = await guardRequest('/push/subscriptions');
  const storage = 'lpg-sub-' + guardSession.deviceId + '-' + guardSession.name;
  const registration = support ? await reg : null;
  const granted = registration && Notification.permission === 'granted';
  guardSub = data.subscriptions.find((s) => s.id === localStorage.getItem(storage));
  const actual = registration ? await registration.pushManager.getSubscription() : null;
  if (action === 'enable' && granted && data.publicKey && !install) {
    const key = Uint8Array.from(atob(data.publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
      c.charCodeAt(0),
    );
    const sub =
      actual ||
      (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    const saved = await guardRequest('/push/subscriptions', 'POST', sub.toJSON());
    localStorage.setItem(storage, saved.id);
    return pushInfo('status');
  }
  if (action === 'disable' && guardSub) {
    await guardRequest('/push/subscriptions', 'DELETE', { id: guardSub.id });
    await actual?.unsubscribe();
    localStorage.removeItem(storage);
    return pushInfo('status');
  }
  if (action === 'test' && guardSub && actual) {
    await guardRequest('/push/test', 'POST', { id: guardSub.id });
    return pushInfo('status');
  }
  const ready = !!(guardSub && actual && granted && data.publicKey);
  const reason = install
    ? 'Perlu dipasang di Layar Utama'
    : !registration
      ? 'Tidak didukung atau HTTPS belum siap'
      : Notification.permission === 'denied'
        ? 'Izin ditolak'
        : !data.publicKey
          ? 'VAPID belum dikonfigurasi'
          : ready
            ? 'Siap'
            : 'Belum diaktifkan';
  const status = {
    QUEUED: 'Menunggu',
    ACCEPTED: 'Diterima gateway',
    FAILED: 'Gagal',
    EXPIRED: 'Kedaluwarsa',
  };
  return {
    reason,
    ready,
    install,
    ios,
    allowed: !!(registration && !install && data.publicKey && Notification.permission !== 'denied'),
    permission: support ? Notification.permission : 'unsupported',
    registered: !!guardSub,
    telegram: data.telegram,
    email: data.email,
    channels: ['email', 'telegram'].map((key) => ({
      key, enabled: data[key], at: data[key+'Last']?.at,
      delivery: status[data[key+'Last']?.status] || 'Belum ada pengiriman',
    })),
    sound: audioCtx?.state === 'running',
    delivery: status[guardSub?.status] || 'Belum ada pengiriman',
    at: guardSub?.at,
  };
}
// The USB form must never pass credentials to guardRequest, fetch or storage.
let configuring = false;
async function provisionWifi(action, input) {
  const supported = !!(isSecureContext && navigator.serial?.requestPort);
  if (action === 'status') return {supported};
  const fail = (error) => ({error});
  if (!supported) return fail('Gunakan Chrome atau Edge di laptop dengan HTTPS.');
  if (guardSession.role !== 'operator' || guardSession.source !== 'ESP32' ||
      action !== 'save' || configuring) return fail('Hanya operator pada mode ESP32.');
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const field = (value, min, max) => {
    if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return null;
    const bytes = encoder.encode(value);
    return bytes.length < min || bytes.length > max ? null :
      Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
  };
  const name = field(input.ssid, 1, 32), pass = field(input.password, 8, 63);
  if (!name || !pass) return fail('Nama Wi-Fi perlu 1–32 byte dan kata sandi 8–63 byte.');
  let port, reader, writer, timer, text = '', opened = false;
  const send = line => writer.write(encoder.encode(line + '\n'));
  const timeout = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(() => reader.cancel().catch(()=>{}), ms);
  };
  configuring = true;
  try {
    port = await navigator.serial.requestPort();
    await port.open({baudRate:115200});
    opened = true;
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
    const session = guardSession;
    let nonce;
    timeout(9000);
    // A serial port can reset the controller. Retry only the harmless handshake.
    await send('LPG1 HELLO');
    const hello = setInterval(() => {
      if (!nonce) send('LPG1 HELLO').catch(()=>{});
    }, 1500);
    try {
      while (true) {
        const {value, done} = await reader.read();
        if (done) return fail(nonce ? 'Belum ada konfirmasi. Periksa alat sebelum mencoba lagi.' :
          'Firmware LPG Guard belum merespons. Tidak ada sandi yang dikirim.');
        text += decoder.decode(value, {stream:true});
        const lines = text.split('\n');
        text = lines.pop().slice(-512);
        for (const raw of lines) {
          const [id, state, arg, token] = raw.trim().split(' ');
          if (id !== 'LPG1') continue;
          if (state === 'BUSY') return fail('Alat terkunci atau sedang sibuk. Periksa status di meja.');
          if (state === 'INVALID') return fail('Format Wi-Fi ditolak alat.');
          if (!nonce && state === 'READY') {
            if (session !== guardSession || arg !== session.deviceId || !/^[a-f0-9]{32}$/.test(token))
              return fail('Identitas alat tidak cocok. Sandi tidak dikirim.');
            nonce = token;
            clearInterval(hello);
            timeout(27000);
            await send('LPG1 SET ' + nonce + ' ' + name + ' ' + pass);
          } else if (nonce && arg === nonce) {
            if (state === 'SAVED' || state === 'NO_BROKER') return {saved:true, broker:state==='SAVED'};
            if (state === 'FAILED') return fail('Wi-Fi gagal tersambung. Jaringan lama dipertahankan.');
            if (state === 'STORAGE') return fail('Alat gagal menyimpan jaringan.');
            return fail('Waktu pengaturan habis. Coba kembali saat alat siap.');
          }
        }
      }
    } finally { clearInterval(hello); }
  } catch (e) {
    return fail(e.name === 'NotFoundError' ? 'Pemilihan port dibatalkan.' :
      'USB tidak tersedia. Tutup Serial Monitor dan periksa kabel data.');
  } finally {
    clearTimeout(timer);
    reader?.releaseLock();
    writer?.releaseLock();
    if (opened) await port.close().catch(()=>{});
    configuring = false;
  }
}
async function guardCall(path, method, json) {
  try {
    return JSON.stringify(
      path === '#wifi' ? await provisionWifi(method, JSON.parse(json)) :
      path === '#push' ? await pushInfo(method) : await guardRequest(path, method, JSON.parse(json)),
    );
  } catch (e) {
    return JSON.stringify({ error: e.message || 'Jaringan bermasalah', status: e.status });
  }
}
Object.assign(window, { guardCall, guardId, guardListen, guardClose, reduceMotion, guardMotion });
