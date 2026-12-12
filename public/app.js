const $ = (id) => document.getElementById(id);
const NAMA = {
  api: 'Api terdeteksi, valve ditutup otomatis', gas: 'Kebocoran gas terdeteksi, valve ditutup otomatis',
  reset: 'Alarm di-reset, valve dibuka', reset_ditolak: 'Reset ditolak, gas atau api masih terdeteksi',
  valve_tutup: 'Valve ditutup manual', valve_buka: 'Valve dibuka kembali',
  online: 'Alat terhubung', offline: 'Alat terputus',
};
const tenang = matchMedia('(prefers-reduced-motion: reduce)');
const KELUAR = 'cubic-bezier(.23, 1, .32, 1)';
const jam = (t, detik = true) => new Date(t).toLocaleTimeString('id-ID',
  { hour: '2-digit', minute: '2-digit', ...(detik && { second: '2-digit' }) });

let terkini = null, riwayat = null, menit = 15, idPerintah = null, hapusPesan = 0, suaraNyala = false, audio = null;

function kondisi(s) {
  const d = s.data;
  if (!d) return ['netral', 'Belum ada data', 'Alat belum pernah mengirim data sejak server menyala.'];
  if (!s.online) {
    const akhir = d.adaApi || d.alarmApi ? 'alarm api aktif' : d.adaGas || d.alarmGas ? 'alarm gas aktif' : 'tidak ada alarm';
    return ['waspada', 'Alat offline', `Kondisi sekarang tidak diketahui. Data terakhir: ${akhir}.`];
  }
  if (d.adaApi) return ['bahaya', 'Api terdeteksi', 'Valve gas sudah ditutup otomatis. Periksa lokasi sekarang.'];
  if (d.adaGas) return ['bahaya', 'Kebocoran gas', 'Valve gas sudah ditutup otomatis. Jauhkan sumber api dan buka ventilasi.'];
  if (d.alarmGas || d.alarmApi) return ['waspada', 'Alarm masih aktif', 'Gas dan api sudah tidak terdeteksi. Periksa lokasi, lalu reset alarm.'];
  if (d.pemanasan) return ['waspada', 'Sensor gas pemanasan', 'Deteksi gas aktif sekitar 1 menit setelah alat menyala. Deteksi api sudah aktif.'];
  if (d.valveTutup) return ['aman', 'Aman, valve ditutup', 'Valve ditutup manual. Reset untuk membukanya kembali.'];
  return ['aman', 'Aman', 'Gas dan api tidak terdeteksi.'];
}

function isi(id, teks) { if ($(id).textContent !== teks) $(id).textContent = teks; }

function ubahKondisi(tingkat, judul, jelas) {
  const berganti = $('judul').textContent !== judul;
  $('kondisi').dataset.tingkat = tingkat;
  isi('judul', judul);
  isi('penjelasan', jelas);
  if (berganti && !tenang.matches) {
    $('kata').animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 280, easing: KELUAR });
  }
}

function ubahAdegan(valve, gas, api) {
  Object.assign($('kondisi').dataset, { valve, gas: gas ? 'ya' : 'tidak', api: api ? 'ya' : 'tidak' });
}

const angka = {};
function ubahAngka(id, tujuan) {
  const awal = angka[id];
  if (awal === tujuan) return;
  angka[id] = tujuan;
  if (tujuan === null || awal == null || tenang.matches || document.hidden) return isi(id, tujuan === null ? '-' : String(tujuan));
  const mulai = performance.now();
  requestAnimationFrame(function langkah(kini) {
    if (angka[id] !== tujuan) return;
    const f = Math.min(1, Math.max(0, kini - mulai) / 500);
    isi(id, String(Math.round(awal + (tujuan - awal) * (1 - (1 - f) ** 3))));
    if (f < 1) requestAnimationFrame(langkah);
  });
}

function tampilkan(s) {
  terkini = s;
  const [tingkat, judul, jelas] = kondisi(s);
  const d = s.data;
  ubahKondisi(tingkat, judul, jelas);
  ubahAdegan(!d || !s.online ? '?' : d.valveTutup ? 'tutup' : 'buka', s.online && d.adaGas, s.online && d.adaApi);
  document.title = (tingkat === 'bahaya' ? 'BAHAYA: ' : '') + judul + ' | Deteksi Gas dan Api';
  isi('koneksi', s.online ? 'Alat online' : 'Alat offline');
  $('koneksi').dataset.online = s.online ? 'ya' : 'tidak';

  const alarm = d && (d.alarmGas || d.alarmApi);
  isi('valve', !d || !s.online ? 'Tidak diketahui' : d.valveTutup ? 'Tertutup' : 'Terbuka');
  isi('alarm', !d || !s.online ? 'Tidak diketahui' : alarm ? 'Aktif' : 'Mati');
  isi('waktu', s.terakhir ? jam(s.terakhir) : '-');
  ubahAngka('nilai-gas', s.online ? d.naik : null);
  ubahAngka('nilai-api', s.online ? d.api : null);

  $('formulir').hidden = s.masuk;
  $('tombol').hidden = !s.masuk;
  isi('reset', alarm ? 'Reset alarm, buka valve' : 'Buka valve');
  const menunggu = s.perintah?.status === 'menunggu';
  $('tutup').disabled = !s.online || menunggu || d.valveTutup;
  $('reset').disabled = !s.online || menunggu || !d.valveTutup;
  if (idPerintah && s.perintah?.id === idPerintah && !menunggu) {
    const tutup = s.perintah.nama === 'tutup';
    isi('pesan', { ok: tutup ? 'Valve sudah ditutup.' : 'Valve sudah dibuka.',
      ditolak: 'Reset ditolak alat karena gas atau api masih terdeteksi.',
      kedaluwarsa: 'Alat tidak menjawab. Coba lagi.' }[s.perintah.status]);
    idPerintah = null;
    clearTimeout(hapusPesan);
    hapusPesan = setTimeout(() => isi('pesan', ''), 8000);
  }
  gambarKejadian(s.kejadian);
  bunyikan(tingkat === 'bahaya');
}

let tandaKejadian = '';
function gambarKejadian(daftar) {
  const tanda = daftar.length + (daftar[0]?.waktu || '');
  if (tanda === tandaKejadian) return;
  tandaKejadian = tanda;
  $('kejadian').replaceChildren(...(daftar.length ? daftar.map((k) => {
    const li = document.createElement('li'), w = document.createElement('time'), t = document.createElement('span');
    w.dateTime = k.waktu;
    w.textContent = new Date(k.waktu).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) + ' ' + jam(k.waktu);
    t.textContent = NAMA[k.jenis] || k.jenis;
    if (k.jenis === 'api' || k.jenis === 'gas') t.className = 'penting';
    li.append(w, t);
    return li;
  }) : [Object.assign(document.createElement('li'), { textContent: 'Belum ada kejadian.' })]));
}

$('suara').onclick = () => {
  suaraNyala = !suaraNyala;
  audio ||= new AudioContext();
  audio.resume();
  $('suara').setAttribute('aria-pressed', suaraNyala);
  $('suara').textContent = suaraNyala ? 'Matikan suara' : 'Nyalakan suara';
  if (suaraNyala) bip(660, 0.15);
};
function bip(frekuensi, lama) {
  const o = audio.createOscillator(), g = audio.createGain();
  o.frequency.value = frekuensi; g.gain.value = 0.2;
  o.connect(g).connect(audio.destination);
  o.start(); o.stop(audio.currentTime + lama);
}
function bunyikan(bahaya) { if (bahaya && suaraNyala) bip(880, 0.8); }

const post = async (url, isiData) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(isiData) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.pesan);
  return j;
};
$('formulir').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await post('/api/login', { password: $('password').value });
    $('password').value = '';
    isi('pesan', '');
    ambilStatus();
  } catch (g) { isi('pesan', g.message); }
};
async function perintah(nama) {
  $('tutup').disabled = $('reset').disabled = true;
  clearTimeout(hapusPesan);
  isi('pesan', 'Mengirim ke alat...');
  try { idPerintah = (await post('/api/perintah', { nama })).id; }
  catch (g) { isi('pesan', g.message); if (terkini) tampilkan(terkini); }
}
$('tutup').onclick = () => perintah('tutup');
$('reset').onclick = () => perintah('reset');

const NS = 'http://www.w3.org/2000/svg';
function el(nama, atribut, teks) {
  const e = document.createElementNS(NS, nama);
  for (const [k, v] of Object.entries(atribut)) e.setAttribute(k, v);
  if (teks !== undefined) e.textContent = teks;
  return e;
}

function gambar(wadah, kunci, label, batas, maksMinimal) {
  const L = wadah.clientWidth, T = wadah.clientHeight;
  const m = { kiri: 40, kanan: 10, atas: 16, bawah: 24 };
  const titik = riwayat.titik.filter((p) => p[kunci] !== null);
  if (!titik.length) {
    const k = document.createElement('div');
    k.className = 'kosong'; k.textContent = 'Belum ada data pada rentang ini.';
    return wadah.replaceChildren(k);
  }
  const akhir = Date.now() / 1000, awal = akhir - riwayat.menit * 60;
  const puncak = Math.max(maksMinimal, batas * 1.25, ...titik.map((p) => p[kunci]));
  const langkah = [100, 200, 500, 1000, 2000].find((n) => puncak / n <= 5);
  const maks = Math.ceil(puncak / langkah) * langkah;
  const x = (t) => m.kiri + Math.max(0, (t - awal) / (akhir - awal)) * (L - m.kiri - m.kanan);
  const y = (v) => T - m.bawah - (Math.max(0, v) / maks) * (T - m.atas - m.bawah);
  const svg = el('svg', { viewBox: `0 0 ${L} ${T}`, role: 'img', tabindex: 0,
    'aria-label': `Grafik ${label}, nilai terakhir ${titik.at(-1)[kunci]}, batas bahaya ${batas}. Pakai panah kiri dan kanan untuk membaca nilai.` });

  for (let v = 0; v <= maks; v += langkah) {
    svg.append(el('line', { class: 'kisi', x1: m.kiri, x2: L - m.kanan, y1: y(v), y2: y(v) }),
      el('text', { x: m.kiri - 6, y: y(v) + 4, 'text-anchor': 'end' }, v));
  }
  for (const [f, jangkar] of [[0, 'start'], [0.5, 'middle'], [1, 'end']]) {
    const t = awal + f * (akhir - awal);
    svg.append(el('text', { x: x(t), y: T - 6, 'text-anchor': jangkar }, jam(t * 1000, false)));
  }
  let jalur = '', lalu = -Infinity;
  for (const p of titik) {
    jalur += `${p.t - lalu > riwayat.langkah * 3 ? 'M' : 'L'}${x(p.t).toFixed(1)} ${y(p[kunci]).toFixed(1)}`;
    lalu = p.t;
  }
  const potong = `potong-${kunci}`, klip = el('clipPath', { id: potong });
  klip.append(el('rect', { x: m.kiri, y: 0, width: L - m.kiri - m.kanan, height: T }));
  const grup = el('g', { 'clip-path': `url(#${potong})` }), garis = el('path', { class: 'garis', d: jalur });
  grup.append(garis);
  const sebelum = wadah.gambarTerakhir;
  if (sebelum?.menit === riwayat.menit && !tenang.matches) {
    const geser = Math.min(40, (akhir - sebelum.akhir) / (akhir - awal) * (L - m.kiri - m.kanan));
    garis.animate([{ transform: `translateX(${geser}px)` }, { transform: 'none' }], { duration: 900, easing: KELUAR });
  }
  wadah.gambarTerakhir = { menit: riwayat.menit, akhir };
  svg.append(klip, grup,
    el('line', { class: 'batas', x1: m.kiri, x2: L - m.kanan, y1: y(batas), y2: y(batas) }),
    el('text', { class: 'nama-batas', x: m.kiri + 4, y: y(batas) - 7 }, `Batas ${batas}`));

  const silang = el('line', { class: 'silang', y1: m.atas, y2: T - m.bawah, visibility: 'hidden' });
  const bulat = el('circle', { class: 'titik', r: 5, visibility: 'hidden' });
  const tip = document.createElement('div'), nilai = document.createElement('b'), kapan = document.createElement('span');
  tip.className = 'tip'; tip.hidden = true; tip.append(nilai, kapan);
  svg.append(silang, bulat);
  let i = titik.length - 1;
  const tunjuk = (n) => {
    i = Math.max(0, Math.min(titik.length - 1, n));
    const p = titik[i], px = x(p.t);
    silang.setAttribute('x1', px); silang.setAttribute('x2', px);
    bulat.setAttribute('cx', px); bulat.setAttribute('cy', y(p[kunci]));
    for (const e of [silang, bulat]) e.setAttribute('visibility', 'visible');
    nilai.textContent = p[kunci]; kapan.textContent = jam(p.t * 1000);
    tip.hidden = false;
    tip.style.left = `${Math.max(0, Math.min(px + 10, L - tip.offsetWidth))}px`;
    if (px + 10 + tip.offsetWidth > L) tip.style.left = `${px - 10 - tip.offsetWidth}px`;
  };
  const sembunyi = () => { tip.hidden = true; for (const e of [silang, bulat]) e.setAttribute('visibility', 'hidden'); };
  svg.onpointermove = (e) => {
    const px = e.clientX - svg.getBoundingClientRect().left;
    let dekat = 0;
    titik.forEach((p, n) => { if (Math.abs(x(p.t) - px) < Math.abs(x(titik[dekat].t) - px)) dekat = n; });
    tunjuk(dekat);
  };
  svg.onpointerleave = svg.onblur = sembunyi;
  svg.onkeydown = (e) => {
    const geser = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (geser) { e.preventDefault(); tunjuk(tip.hidden ? titik.length - 1 : i + geser); }
  };
  wadah.replaceChildren(svg, tip);
}

function gambarGrafik() {
  if (!riwayat) return;
  if (document.querySelector('.plot svg:hover, .plot svg:focus')) return;
  gambar($('plot-gas'), 'naik', 'kenaikan gas', terkini?.data?.margin ?? 150, 300);
  gambar($('plot-api'), 'api', 'sensor api', terkini?.data?.batasApi ?? 1500, 4000);
  $('tabel').replaceChildren(...riwayat.titik.toReversed().map((p) => {
    const tr = document.createElement('tr');
    for (const v of [jam(p.t * 1000), p.naik ?? '-', p.api]) tr.append(Object.assign(document.createElement('td'), { textContent: v }));
    return tr;
  }));
}

async function ambilStatus() {
  try {
    const r = await fetch('/api/status', { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error();
    tampilkan(await r.json());
  } catch {
    ubahKondisi('waspada', 'Server tidak terjangkau', 'Kondisi sekarang tidak diketahui. Dashboard mencoba lagi otomatis.');
    ubahAdegan('?', false, false);
    isi('koneksi', 'Terputus'); $('koneksi').dataset.online = 'tidak';
    for (const id of ['valve', 'alarm']) isi(id, 'Tidak diketahui');
    for (const id of ['nilai-gas', 'nilai-api']) ubahAngka(id, null);
    $('tutup').disabled = $('reset').disabled = true;
    document.title = 'Server tidak terjangkau | Deteksi Gas dan Api';
  }
}
async function ambilRiwayat() {
  const diminta = menit;
  try {
    const r = await fetch(`/api/riwayat?menit=${diminta}`);
    if (r.ok && diminta === menit) { riwayat = await r.json(); gambarGrafik(); }
  } catch { }
  if (diminta === menit) $('grafik-baris').classList.remove('memuat');
}
document.querySelectorAll('[name=menit]').forEach((r) => {
  r.onchange = () => { menit = Number(r.value); $('grafik-baris').classList.add('memuat'); ambilRiwayat(); };
});
new ResizeObserver(gambarGrafik).observe($('grafik-baris'));

(async function putar() { await ambilStatus(); setTimeout(putar, 2000); })();
ambilRiwayat();
setInterval(() => { if (!document.hidden && terkini?.online) ambilRiwayat(); }, 10_000);
