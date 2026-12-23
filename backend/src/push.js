import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import webpush from 'web-push';

const validSubscription = (s) =>
  s &&
  typeof s === 'object' &&
  typeof s.endpoint === 'string' &&
  /^https:\/\//.test(s.endpoint) &&
  s.endpoint.length <= 800 &&
  s.keys &&
  typeof s.keys.p256dh === 'string' &&
  typeof s.keys.auth === 'string' &&
  s.keys.p256dh.length <= 300 &&
  s.keys.auth.length <= 100;

export function createPush({ dataDir = null, env = {}, demo = false, cloud = null } = {}) {
  const file = dataDir ? join(dataDir, 'push.json') : null;
  let publicKey = env.LIVE_VAPID_PUBLIC || env.VAPID_PUBLIC || '';
  let privateKey = env.LIVE_VAPID_PRIVATE || env.VAPID_PRIVATE || '';
  const subject = env.LIVE_VAPID_SUBJECT || env.VAPID_SUBJECT || 'mailto:lpg-guard@example.com';
  let subscriptions = [];
  const fixedKeys = Boolean(publicKey && privateKey);
  let persistence = file ? 'file' : 'memory';
  let writable = false;
  let writes = Promise.resolve();

  if (file && existsSync(file)) {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof data.publicKey === 'string' && data.publicKey) publicKey = publicKey || data.publicKey;
      if (typeof data.privateKey === 'string' && data.privateKey) privateKey = privateKey || data.privateKey;
      if (Array.isArray(data.subscriptions)) {
        subscriptions = data.subscriptions.filter((s) => validSubscription(s) && typeof s.user === 'string');
      }
    } catch {
      // abaikan berkas rusak
    }
  }

  if (!publicKey || !privateKey) {
    const keys = webpush.generateVAPIDKeys();
    publicKey = keys.publicKey;
    privateKey = keys.privateKey;
  }
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  } catch {
    const keys = webpush.generateVAPIDKeys();
    publicKey = keys.publicKey;
    privateKey = keys.privateKey;
    webpush.setVapidDetails(subject, publicKey, privateKey);
  }

  function save() {
    const snapshot = { publicKey, subscriptions: [...subscriptions] };
    if (!fixedKeys) snapshot.privateKey = privateKey;
    if (writable) {
      writes = writes.then(async () => {
        await cloud.savePush(snapshot);
        persistence = 'postgres';
      }).catch(() => {
        persistence = 'temporary';
        console.error('Penyimpanan notifikasi ke database gagal.');
      });
    }
    if (!file || writable) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(snapshot), {mode:0o600});
    } catch (err) {
      console.error('Gagal menyimpan data push:', err?.message || err);
    }
  }
  async function restore() {
    if (!cloud?.loadPush || demo) return;
    try {
      const data = await cloud.loadPush();
      if (data && !fixedKeys && data.publicKey && data.privateKey) {
        webpush.setVapidDetails(subject, data.publicKey, data.privateKey);
        publicKey = data.publicKey;
        privateKey = data.privateKey;
      }
      if (data) {
        subscriptions = data.publicKey === publicKey && Array.isArray(data.subscriptions)
          ? data.subscriptions.filter(s => validSubscription(s) && typeof s.user === 'string').slice(-40) : [];
      }
      writable = true;
      persistence = 'postgres';
      if (!data || data.publicKey !== publicKey) {
        save();
        await writes;
      }
    } catch {
      // Do not overwrite a stored identity if a read failed.
      persistence = 'temporary';
      console.error('Langganan push tidak dapat dipulihkan. Periksa database dan kunci penyimpanan.');
    }
  }
  if (file && !existsSync(file) && !cloud) save();

  function countFor(user) {
    return subscriptions.filter((s) => s.user === user).length;
  }

  async function deliver(targets, payload, urgency = 'normal') {
    if (!targets.length) return 0;
    let sent = 0;
    const body = JSON.stringify(payload);
    await Promise.allSettled(
      targets.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
            body,
            { TTL: 3600, urgency, timeout: 10000 },
          );
          sent += 1;
        } catch (err) {
          console.warn('Push tidak diterima layanan:', err?.statusCode || 'jaringan');
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            subscriptions = subscriptions.filter((s) => s.endpoint !== sub.endpoint);
            save();
          }
        }
      }),
    );
    return sent;
  }

  return {
    restore,
    flush: () => writes,
    get publicKey() { return publicKey; },
    get persistence() { return persistence; },
    get enabled() {
      return Boolean(publicKey && privateKey);
    },
    count() {
      return subscriptions.length;
    },
    countFor,
    subscribe(subscription, user) {
      if (!validSubscription(subscription)) return false;
      const existing = subscriptions.find(s => s.endpoint === subscription.endpoint);
      if (existing?.user === user && existing.keys.auth === subscription.keys.auth &&
          existing.keys.p256dh === subscription.keys.p256dh && persistence !== 'temporary') return true;
      const clean = {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
        user,
        at: new Date().toISOString(),
        demo,
      };
      subscriptions = subscriptions.filter((s) => s.endpoint !== clean.endpoint);
      subscriptions.push(clean);
      if (subscriptions.length > 40) subscriptions.shift();
      save();
      return true;
    },
    unsubscribe(endpoint, user) {
      const before = subscriptions.length;
      subscriptions = subscriptions.filter((s) => s.endpoint !== endpoint || s.user !== user);
      if (subscriptions.length !== before) save();
      return subscriptions.length !== before;
    },
    async sendEvent(event, location, deviceId) {
      if (!subscriptions.length) return 0;
      const quiet = new Set([
        'Pemanasan sensor gas dimulai',
        'Sensor gas siap',
        'Perangkat terhubung',
        'Perangkat terhubung kembali',
        'Katup ditutup otomatis',
        'Katup dibuka otomatis',
      ]);
      if (quiet.has(event.title)) return 0;
      const danger = event.level === 'danger';
      const payload = {
        title: `LPG Guard · ${event.title}`,
        body: `${location}${deviceId ? ` · ${deviceId}` : ''}\n${event.detail || 'Ada update dari perangkat.'}`,
        tag: event.id,
        url: '/',
        level: event.level,
        type: event.type,
      };
      return deliver(subscriptions, payload, danger ? 'high' : 'normal');
    },
    async test(user, endpoint) {
      const targets = subscriptions.filter((s) => s.user === user && (!endpoint || s.endpoint === endpoint));
      const sent = await deliver(
        targets,
        {
          title: '[UJI] LPG Guard',
          body: 'Notifikasi HP berhasil aktif. Anda akan menerima pemberitahuan saat ada alarm atau perubahan penting.',
          tag: `test-${Date.now()}`,
          url: '/',
          level: 'info',
          type: 'test',
        },
        'normal',
      );
      return { total: targets.length, sent };
    },
  };
}
