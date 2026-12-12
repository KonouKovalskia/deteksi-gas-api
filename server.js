const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const OFFLINE_MS = 10_000;
const SIMPAN_MS = 10_000;
const PERINTAH_MS = 15_000;
const SESI_MS = 12 * 3600_000;
const RENTANG = { 15: 10, 60: 30, 1440: 600 };

const SKEMA = `
  create table if not exists pembacaan (
    id bigserial primary key,
    waktu timestamptz not null default now(),
    gas int not null,
    naik int,
    api int not null,
    status text not null
  );
  create index if not exists pembacaan_waktu on pembacaan (waktu);
  create table if not exists kejadian (
    id bigserial primary key,
    waktu timestamptz not null default now(),
    jenis text not null
  );`;

const ANGKA = ['gas', 'naik', 'margin', 'api', 'batasApi'];
const BENAR_SALAH = ['adaGas', 'adaApi', 'alarmGas', 'alarmApi', 'valveTutup', 'pemanasan'];

function periksaData(d) {
  if (!d || typeof d !== 'object') return null;
  const h = {};
  for (const k of ANGKA) {
    if (!Number.isInteger(d[k]) || Math.abs(d[k]) > 4095) return null;
    h[k] = d[k];
  }
  for (const k of BENAR_SALAH) {
    if (typeof d[k] !== 'boolean') return null;
    h[k] = d[k];
  }
  if (h.pemanasan) h.naik = null;
  return h;
}

function cariKejadian(lama, baru) {
  const l = lama || { alarmGas: false, alarmApi: false, valveTutup: false };
  const alarmLama = l.alarmGas || l.alarmApi;
  const alarmBaru = baru.alarmGas || baru.alarmApi;
  const k = [];
  if (baru.alarmApi && !l.alarmApi) k.push('api');
  if (baru.alarmGas && !l.alarmGas) k.push('gas');
  if (alarmLama && !alarmBaru) k.push('reset');
  if (!alarmLama && !alarmBaru && baru.valveTutup !== l.valveTutup) {
    k.push(baru.valveTutup ? 'valve_tutup' : 'valve_buka');
  }
  return k;
}

function statusRingkas(d) {
  if (d.adaApi) return 'api';
  if (d.adaGas) return 'gas';
  if (d.alarmGas || d.alarmApi) return 'alarm';
  if (d.pemanasan) return 'pemanasan';
  return 'aman';
}

function samaRahasia(a, b) {
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

const BERKAS = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/font.woff2': ['font.woff2', 'font/woff2'],
  '/ikon.svg': ['ikon.svg', 'image/svg+xml'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

function buatServer({ db, kunciAlat, password }) {
  let data = null;
  let terakhir = 0;
  let online = false;
  let terakhirSimpan = 0;
  let perintah = null;
  let idTerakhir = 0;
  let kejadian = [];
  const sesi = new Map();
  let gagalLogin = [];

  const catat = async (jenis) => {
    const k = { waktu: new Date().toISOString(), jenis };
    kejadian = [k, ...kejadian].slice(0, 30);
    await db.query('insert into kejadian (waktu, jenis) values ($1, $2)', [k.waktu, jenis])
      .catch((e) => console.error('Gagal menyimpan kejadian:', e.message));
  };

  const segarkan = () => {
    if (online && Date.now() - terakhir > OFFLINE_MS) {
      online = false;
      catat('offline');
    }
    if (perintah?.status === 'menunggu' && Date.now() > perintah.sampai) perintah.status = 'kedaluwarsa';
  };

  const sudahMasuk = (req) => {
    const token = /(?:^|;\s*)sesi=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
    const habis = token && sesi.get(token);
    if (!habis) return false;
    if (habis < Date.now()) { sesi.delete(token); return false; }
    return true;
  };

  async function terimaAlat(req, res) {
    if (!samaRahasia(req.headers['x-kunci-alat'] || '', kunciAlat)) return teks(res, 401, 'kunci salah');
    const isi = await bacaJson(req);
    const baru = periksaData(isi);
    if (!baru) return teks(res, 400, 'data tidak valid');

    segarkan();
    const lama = data;
    data = baru;
    terakhir = Date.now();
    const daftar = [];
    if (!online) { online = true; daftar.push('online'); }
    daftar.push(...cariKejadian(lama, baru));

    if (perintah?.status === 'menunggu' && isi.ack === perintah.id) {
      perintah.status = isi.berhasil === true ? 'ok' : 'ditolak';
      if (perintah.status === 'ditolak') daftar.push('reset_ditolak');
    }
    teks(res, 200, perintah?.status === 'menunggu' ? `${perintah.id} ${perintah.nama}` : '0');

    for (const j of daftar) catat(j);
    if (terakhir - terakhirSimpan >= SIMPAN_MS || daftar.length) {
      terakhirSimpan = terakhir;
      db.query('insert into pembacaan (gas, naik, api, status) values ($1, $2, $3, $4)',
        [baru.gas, baru.naik, baru.api, statusRingkas(baru)])
        .catch((e) => console.error('Gagal menyimpan pembacaan:', e.message));
    }
  }

  async function login(req, res) {
    gagalLogin = gagalLogin.filter((t) => t > Date.now() - 60_000);
    if (gagalLogin.length >= 10) return json(res, 429, { pesan: 'Terlalu banyak percobaan. Tunggu 1 menit.' });
    const isi = await bacaJson(req);
    if (typeof isi?.password !== 'string' || !samaRahasia(isi.password, password)) {
      gagalLogin.push(Date.now());
      return json(res, 401, { pesan: 'Password salah.' });
    }
    const token = crypto.randomBytes(32).toString('hex');
    for (const [t, habis] of sesi) if (habis < Date.now()) sesi.delete(t);
    sesi.set(token, Date.now() + SESI_MS);
    const aman = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `sesi=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESI_MS / 1000}${aman}`);
    json(res, 200, { ok: true });
  }

  async function kirimPerintah(req, res) {
    if (!sudahMasuk(req)) return json(res, 401, { pesan: 'Masuk dulu untuk mengontrol alat.' });
    const isi = await bacaJson(req);
    if (!['tutup', 'reset'].includes(isi?.nama)) return json(res, 400, { pesan: 'Perintah tidak dikenal.' });
    segarkan();
    if (!online) return json(res, 409, { pesan: 'Alat sedang offline, perintah tidak dikirim.' });
    idTerakhir = Math.max(idTerakhir + 1, Math.floor(Date.now() / 1000));
    perintah = { id: idTerakhir, nama: isi.nama, status: 'menunggu', sampai: Date.now() + PERINTAH_MS };
    json(res, 202, { id: perintah.id });
  }

  async function riwayat(url, res) {
    const menit = Number(url.searchParams.get('menit'));
    const langkah = RENTANG[menit];
    if (!langkah) return json(res, 400, { pesan: 'Rentang tidak dikenal.' });
    const { rows } = await db.query(
      `select (floor(extract(epoch from waktu) / $1::int) * $1::int)::float8 as t,
              max(naik) as naik, min(api) as api
       from pembacaan where waktu > now() - $2::int * interval '1 minute'
       group by 1 order by 1`, [langkah, menit]);
    json(res, 200, { langkah, menit, titik: rows });
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    try {
      const url = new URL(req.url, 'http://x');
      const rute = `${req.method} ${url.pathname}`;
      if (rute === 'POST /api/alat') return await terimaAlat(req, res);
      if (rute === 'POST /api/login') return await login(req, res);
      if (rute === 'POST /api/perintah') return await kirimPerintah(req, res);
      if (rute === 'GET /api/riwayat') return await riwayat(url, res);
      if (rute === 'GET /api/status') {
        segarkan();
        return json(res, 200, {
          online, data, terakhir: terakhir || null, kejadian, masuk: sudahMasuk(req),
          perintah: perintah && { id: perintah.id, nama: perintah.nama, status: perintah.status },
        });
      }
      const berkas = req.method === 'GET' && Object.hasOwn(BERKAS, url.pathname) && BERKAS[url.pathname];
      if (!berkas) return teks(res, 404, 'tidak ditemukan');
      res.writeHead(200, { 'Content-Type': berkas[1] });
      res.end(fs.readFileSync(path.join(__dirname, 'public', berkas[0])));
    } catch (e) {
      if (!e.kode) console.error(e);
      if (!res.headersSent) json(res, e.kode || 500, { pesan: e.kode ? e.message : 'Server bermasalah.' });
    }
  });

  const jam = setInterval(segarkan, 2000);
  jam.unref();
  server.on('close', () => clearInterval(jam));
  server.muatKejadian = async () => {
    kejadian = (await db.query('select waktu, jenis from kejadian order by waktu desc, id desc limit 30')).rows;
  };
  return server;
}

async function bacaJson(req) {
  const gagal = (kode, m) => Object.assign(new Error(m), { kode });
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw gagal(415, 'Harus JSON.');
  let isi = '';
  for await (const p of req) {
    isi += p;
    if (isi.length > 2000) throw gagal(413, 'Data terlalu besar.');
  }
  try { return JSON.parse(isi); } catch { throw gagal(400, 'JSON rusak.'); }
}
function teks(res, kode, isi) {
  res.writeHead(kode, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(isi);
}
function json(res, kode, isi) {
  res.writeHead(kode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(isi));
}

async function mulai() {
  const { DATABASE_URL, KUNCI_ALAT = '', PASSWORD_ADMIN = '', PORT = 3000 } = process.env;
  if (!DATABASE_URL || KUNCI_ALAT.length < 16 || PASSWORD_ADMIN.length < 8) {
    throw new Error('Isi DATABASE_URL, KUNCI_ALAT (min. 16 karakter), dan PASSWORD_ADMIN (min. 8 karakter).');
  }
  const { Pool } = require('pg');
  const db = new Pool({ connectionString: DATABASE_URL, max: 4, connectionTimeoutMillis: 10_000 });
  db.on('error', (e) => console.error('Koneksi database terputus:', e.message));
  await db.query(SKEMA);
  const server = buatServer({ db, kunciAlat: KUNCI_ALAT, password: PASSWORD_ADMIN });
  await server.muatKejadian();
  server.listen(PORT, () => console.log(`Dashboard jalan di port ${PORT}`));
}

if (require.main === module) mulai().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { buatServer, cariKejadian, periksaData };
