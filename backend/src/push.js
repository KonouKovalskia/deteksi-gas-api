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

export function createPush({ dataDir = null, env = {}, demo = false } = {}) {
  const file = dataDir ? join(dataDir, 'push.json') : null;
  let publicKey = env.LIVE_VAPID_PUBLIC || env.VAPID_PUBLIC || '';
  let privateKey = env.LIVE_VAPID_PRIVATE || env.VAPID_PRIVATE || '';
  const subject = env.LIVE_VAPID_SUBJECT || env.VAPID_SUBJECT || 'mailto:lpg-guard@example.com';
  let subscriptions = [];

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
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ publicKey, privateKey, subscriptions }));
    } catch (err) {
      console.error('Gagal menyimpan data push:', err?.message || err);
    }
  }
  if (file && !existsSync(file)) save();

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
            { TTL: 3600, urgency },
          );
          sent += 1;
        } catch (err) {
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
    publicKey,
    get enabled() {
      return Boolean(publicKey && privateKey);
    },
    count() {
      return subscriptions.length;
    },
    countFor,
    subscribe(subscription, user) {
      if (!validSubscription(subscription)) return false;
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
    unsubscribe(endpoint) {
      const before = subscriptions.length;
      subscriptions = subscriptions.filter((s) => s.endpoint !== endpoint);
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
    async test(user) {
      const targets = subscriptions.filter((s) => s.user === user);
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
