const URL_SERVER = process.env.URL_SERVER || 'http://localhost:3000';
const mulai = Date.now();
const s = { alarmGas: false, alarmApi: false, manual: false, ack: 0, berhasil: true };
const acak = (n) => Math.round((Math.random() - 0.5) * n);

async function kirim() {
  const detik = ((Date.now() - mulai) / 1000) % 100;
  const naik = (detik > 30 && detik < 45 ? 420 : 15) + acak(30);
  const api = (detik > 70 && detik < 80 ? 600 : 3900) + acak(100);
  const adaGas = naik > 150, adaApi = api < 1500;
  s.alarmGas ||= adaGas; s.alarmApi ||= adaApi;
  const r = await fetch(`${URL_SERVER}/api/alat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Kunci-Alat': process.env.KUNCI_ALAT },
    body: JSON.stringify({
      gas: 900 + naik, naik, margin: 150, api, batasApi: 1500, adaGas, adaApi,
      alarmGas: s.alarmGas, alarmApi: s.alarmApi,
      valveTutup: s.alarmGas || s.alarmApi || s.manual, pemanasan: false,
      ack: s.ack, berhasil: s.berhasil,
    }),
  });
  const balasan = await r.text();
  console.log(r.status, `naik=${naik} api=${api}`, balasan);
  const [id, nama] = balasan.split(' ');
  if (r.ok && nama && Number(id) !== s.ack) {
    s.ack = Number(id);
    s.berhasil = nama === 'tutup' || !(adaGas || adaApi);
    if (nama === 'tutup') s.manual = true;
    else if (s.berhasil) s.alarmGas = s.alarmApi = s.manual = false;
  }
}
setInterval(() => kirim().catch((e) => console.error(e.message)), 2000);
