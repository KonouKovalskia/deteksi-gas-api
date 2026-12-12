const test = require('node:test');
const assert = require('node:assert');
const { buatServer, cariKejadian, periksaData } = require('./server');

const aman = { gas: 900, naik: 10, margin: 150, api: 3900, batasApi: 1500, adaGas: false, adaApi: false,
  alarmGas: false, alarmApi: false, valveTutup: false, pemanasan: false };
const bocor = { ...aman, naik: 400, adaGas: true, alarmGas: true, valveTutup: true };

test('kejadian dicatat sekali per perubahan', () => {
  assert.deepEqual(cariKejadian(null, aman), []);
  assert.deepEqual(cariKejadian(aman, bocor), ['gas']);
  assert.deepEqual(cariKejadian(bocor, bocor), []);
  assert.deepEqual(cariKejadian(bocor, { ...bocor, alarmApi: true }), ['api']);
  assert.deepEqual(cariKejadian(bocor, aman), ['reset']);
  assert.deepEqual(cariKejadian(aman, { ...aman, valveTutup: true }), ['valve_tutup']);
  assert.deepEqual(cariKejadian({ ...aman, valveTutup: true }, aman), ['valve_buka']);
});

test('data rusak ditolak', () => {
  assert.equal(periksaData({ ...aman, gas: '900' }), null);
  assert.equal(periksaData({ ...aman, alarmGas: 1 }), null);
  assert.equal(periksaData({ ...aman, pemanasan: true }).naik, null);
});

test('alur alat, login, dan perintah', async (t) => {
  const server = buatServer({ db: { query: async () => ({ rows: [] }) }, kunciAlat: 'kunci', password: 'rahasia' });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://localhost:${server.address().port}`;
  const post = (p, isi, h = {}) => fetch(dasar + p, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(isi) });
  const alat = async (isi) => (await post('/api/alat', isi, { 'X-Kunci-Alat': 'kunci' })).text();
  const status = async () => (await fetch(dasar + '/api/status')).json();

  assert.equal((await post('/api/alat', aman, { 'X-Kunci-Alat': 'salah' })).status, 401);
  assert.equal((await post('/api/perintah', { nama: 'reset' })).status, 401);
  assert.equal((await post('/api/login', { password: 'x' })).status, 401);
  const cookie = (await post('/api/login', { password: 'rahasia' })).headers.get('set-cookie').split(';')[0];
  assert.equal((await post('/api/perintah', { nama: 'tutup' }, { cookie })).status, 409);

  assert.equal(await alat(bocor), '0');
  const { id } = await (await post('/api/perintah', { nama: 'reset' }, { cookie })).json();
  assert.equal(await alat(bocor), `${id} reset`);
  assert.equal(await alat({ ...bocor, ack: id, berhasil: false }), '0');
  const s = await status();
  assert.equal(s.perintah.status, 'ditolak');
  assert.deepEqual(s.kejadian.map((k) => k.jenis), ['reset_ditolak', 'gas', 'online']);

  for (let i = 0; i < 10; i++) await post('/api/login', { password: 'x' });
  assert.equal((await post('/api/login', { password: 'rahasia' })).status, 429);
});
