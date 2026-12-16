# LPG Guard

Sistem deteksi dini gas dan api berbasis ESP32 untuk tugas Pemrograman Platform IoT. Sensor gas MQ-2 dan sensor api KY-026 dibaca langsung oleh ESP32; saat bahaya, buzzer berbunyi cepat *tititititi* untuk gas dan panjang *tiiitt tiiitt* untuk api, relay menutup katup gas, dan dashboard web menampilkan peringatan.

- Dashboard online: **https://lpg-guard.onrender.com**
- Repo: **https://github.com/KonouKovalskia/deteksi-gas-api**
- Firmware: **Arduino IDE** — `firmware/deteksi_gas_web/deteksi_gas_web.ino` (board DOIT ESP32 DEVKIT V1, core *esp32 by Espressif Systems 4.0.0*, tanpa library tambahan)

## Alur kerja singkat

| Kondisi | Yang terjadi |
| --- | --- |
| Gas atau api terdeteksi | Status **BAHAYA** (merah), buzzer berbunyi *tititititi* (gas) atau *tiiitt tiiitt* (api), katup gas menutup otomatis, insiden & kejadian tercatat. |
| Operator menekan **Matikan Buzzer** | Buzzer langsung berhenti. Status tetap **BAHAYA** sampai gas/api benar-benar hilang. Bisa dinyalakan lagi. |
| Gas dan api sudah hilang | Alarm pulih **otomatis**: status **AMAN** (hijau), buzzer siap untuk kejadian berikutnya, katup membuka otomatis. **Tidak ada reset yang mengunci.** |
| Perangkat terputus | Status **TERPUTUS**, data terakhir ditandai, tombol kontrol dinonaktifkan. Alarm lokal di ESP32 tetap jalan tanpa internet. |
| Belum pernah diatur Wi-Fi | ESP32 membuka hotspot **`LPG-Guard-Setup`**. Atur Wi-Fi + `KUNCI_ALAT` dari HP lewat `http://192.168.4.1` — **tanpa laptop**. |

## Struktur folder

```
LPG GUARD/
├─ backend/
│  ├─ src/            server.js, store.js, simulator.js, errors.js
│  └─ test/           server.test.js (tes otomatis)
├─ dashboard/         dashboard web (HTML/CSS/JS + font lokal, tanpa build step)
├─ firmware/
│  └─ deteksi_gas_web/  deteksi_gas_web.ino, setup_page.h (halaman hotspot)
├─ docs/              PANDUAN_ALAT.md, ARSITEKTUR.md
├─ README.md
├─ .env.example       contoh konfigurasi server lokal
├─ Demo-LPG-Guard.cmd klik dua kali untuk demo lokal Windows
├─ package.json       scripts: start, demo, test (tanpa dependensi npm)
└─ server.js          pintu masuk server
```

## Cara menghubungkan ESP32 ke Wi-Fi (tanpa laptop)

Firmware v2.2 punya mode pengaturan mandiri dengan halaman setup bergaya dashboard (font Plus Jakarta Sans & Barlow Condensed di-embed, logo baru). Hotspot **`LPG-Guard-Setup`** terbuka otomatis jika:

- Wi-Fi belum pernah diatur, atau
- Wi-Fi tersimpan gagal tersambung (setelah ±25 detik saat menyala), atau
- `KUNCI_ALAT` ditolak server 3 kali berturut-turut, atau
- Wi-Fi putus lebih dari 60 detik, atau
- operator menekan **Perangkat → Ganti Wi-Fi ESP32** di dashboard, atau
- mengirim huruf `w` lewat Serial Monitor.

Langkah dari HP:

1. Nyalakan ESP32 lewat adaptor. Tunggu sampai hotspot **`LPG-Guard-Setup`** muncul di daftar Wi-Fi HP.
2. Sambungkan HP ke hotspot tersebut (tanpa sandi). Jika muncul peringatan "tanpa internet", pilih tetap tersambung.
3. Buka browser ke **`http://192.168.4.1`** (biasanya juga muncul otomatis sebagai halaman login jaringan).
4. Tekan **Pindai Wi-Fi sekitar**, pilih Wi-Fi rumah (harus **2,4 GHz**), isi sandi Wi-Fi.
5. Tempel **`KUNCI_ALAT`** dari dashboard Render (menu Environment) di kolom Kunci alat. Alamat server biarkan `https://lpg-guard.onrender.com`.
6. Tekan **Simpan & sambungkan**. ESP32 restart sendiri, menyambung ke Wi-Fi, lalu muncul **Online** di dashboard.

Pengaturan tersimpan di memori ESP32 (NVS), jadi setelah ini alat cukup memakai adaptor. Untuk pindah Wi-Fi kapan saja, ulangi lewat tombol **Ganti Wi-Fi ESP32** di halaman Perangkat atau biarkan hotspot terbuka otomatis saat ESP32 gagal tersambung.

> Catatan keamanan: hotspot setup tidak memakai sandi dan hanya aktif saat pengaturan (maksimal 5 menit bila dipicu dari dashboard). Jangan mengganti Wi-Fi saat bahaya aktif.

## Coba dashboard lokal tanpa alat (mode demo)

Butuh Node.js 22.13 atau lebih baru. Tidak perlu `npm install`.

```powershell
npm run demo
```

Atau klik dua kali `Demo-LPG-Guard.cmd`, lalu buka **http://127.0.0.1:8787**.

| Akun demo | Nama pengguna | Kata sandi | Akses |
| --- | --- | --- | --- |
| Operator | `operator` | `operator-demo` | Lihat + kontrol buzzer, katup, tes, skenario |
| Pemantau | `pemantau` | `pemantau-demo` | Lihat saja |

Di Monitor akan muncul kartu **Mode demo → Coba skenario**. Aktifkan **Gas bocor** → status BAHAYA & buzzer (simulasi) → tekan **Matikan Buzzer** → **Kembalikan normal** untuk melihat pemulihan otomatis. Mode demo hanya mendengarkan di komputer sendiri.

## Fitur dashboard

- **Halaman login** — hero gradient dengan teks latar beranimasi, pilih peran **Operator / Pemantau** (username terisi otomatis), tombol lihat/sembunyikan sandi, indikator Caps Lock, animasi loading & error, info cold start Render, dan tombol ganti tema.
- **Desain** mengikuti bahasa visual referensi: font *Plus Jakarta Sans*, *Barlow Condensed*, *DM Mono*; logo perisai-flame LPG Guard baru; tema gelap dan **tema terang**; **8 palet warna** (Segar, Senja, Samudra, Lavender, Matcha, Neon, Karamel, Es) yang mengubah aksen, warna ikon, angka tile (`SIAP`, `BUKA`, dll), warna permukaan, chart, dan tombol FAB — bisa dipilih di Info atau di bagian bawah Kontrol cepat; kartu radius 28px; hero dengan blob aurora bergerak, **partikel kanvas beranimasi sesuai status** (melayang tenang saat aman, percikan naik saat bahaya), dan teks latar beranimasi (`AMAN` / `BAHAYA` / `PANAS` / `PUTUS`); sidebar desktop dan dock mobile sederhana dengan indikator bulat yang meluncur halus.
- **Monitor** — hero status besar dengan transisi halus (AMAN / BAHAYA / PEMANASAN / TERPUTUS), teks status fun *“Zona aman · LPG Guard berjaga”*, banner peringatan kontekstual, kartu ringkasan 4 tile (buzzer, katup, gas, api), kartu sensor dengan meter, grafik dengan kontrol **Sensor** (Gas/Api) dan **Rentang** (1/5/15 mnt) yang dipisah jelas + tooltip & statistik, kartu katup gas, kejadian terbaru, dan pintasan.
- **Notifikasi (ikon lonceng)** — panel notifikasi berisi update terbaru: siapa yang mematikan/menyalakan buzzer atau katup (mis. *“oleh operator melalui dashboard”*), alarm, perangkat online/offline; titik merah penanda belum dibaca; tombol **Bagikan status** (Web Share/clipboard) dan **Semua riwayat**.
- **Riwayat** — **Kejadian** (cari, filter jenis & waktu) dan **Insiden** (kartu episode bahaya dengan durasi, pemicu, puncak ADC, mute, katup; ketuk untuk detail). Ekspor CSV.
- **Perangkat** — panduan Wi-Fi tanpa laptop + tips pindah ke hotspot laptop 2,4 GHz/server lokal, tombol **Ganti Wi-Fi ESP32**, info ESP32 (firmware, uptime, IP, SSID, RSSI), ambang sensor, **Tes buzzer** & **Kalibrasi ulang gas**, perintah terakhir, dan diagnostik.
- **Info** — profil & keluar, tema Gelap/Terang, palet warna, suara peringatan browser (pola gas/api, tidak memengaruhi buzzer fisik), ekspor CSV, panduan perilaku alarm, dan peta pin.
- **Kontrol cepat (FAB)** — di desktop berada di paling bawah sidebar, di mobile menjadi tombol tengah dock. Saat bahaya langsung menjadi **Matikan Buzzer** (merah berdenyut); saat aman membuka bottom sheet berisi aksi kontrol, tes, kalibrasi, Wi-Fi, dan pemilih palet warna.
- **Peran** — `pemantau` hanya melihat; semua kontrol dinonaktifkan dan ditolak server.

## Firmware ESP32

File: `firmware/deteksi_gas_web/deteksi_gas_web.ino` (+ `setup_page.h`)  
Board: **DOIT ESP32 DEVKIT V1** — FQBN `esp32:esp32:esp32doit-devkit-v1`  
Core: **esp32 by Espressif Systems 4.0.0** — tidak perlu library tambahan.

### Perilaku

- **Buzzer:** gas = pola cepat *tititititi* (2200 Hz, nyala 80 ms / jeda 80 ms); api = pola panjang *tiiitt tiiitt* (3200 Hz, nyala 650 ms / jeda 350 ms); tes buzzer = pola gas 1,5 detik. Suara browser mengikuti pola yang sama.
- **Pemanasan:** sensor gas 60 detik di udara bersih. Baseline disimpan di NVS; kalibrasi ulang lewat dashboard atau tombol serial `b` di udara bersih.
- **Ambang gas:** alarm jika `ADC - baseline > GAS_MARGIN` (default 150) dengan histeresis 30 ADC; alarm berhenti setelah pembacaan turun dan stabil 3 detik.
- **Ambang api:** alarm jika `ADC < FLAME_THRESHOLD` (default 1500), berhenti setelah 1 detik stabil. Sensor api dicopot → `PAKAI_SENSOR_API = false` (default).
- **Kirim data:** tiap ±1 detik dan langsung saat ada perubahan penting (bahaya, mute, katup, ack perintah). Perintah dari dashboard dikonfirmasi ulang (ack) sehingga status tombol akurat.
- **Lokal:** alarm, buzzer, relay, dan LED tetap bekerja walau Wi-Fi/server mati.

### Konfigurasi di bagian atas `.ino`

| Konstanta | Default | Keterangan |
| --- | --- | --- |
| `WIFI_SSID`, `WIFI_PASSWORD` | kosong | Cadangan; nilai dari mode setup Wi-Fi (NVS) diprioritaskan. |
| `SERVER_URL` | `https://lpg-guard.onrender.com` | Bisa diubah lewat halaman setup Wi-Fi; untuk uji lokal isi `http://IP-laptop:8787`. |
| `KUNCI_ALAT` | placeholder | Cadangan; bisa diisi lewat halaman setup Wi-Fi (disimpan di NVS). Harus sama dengan server/Render. |
| `ID_ALAT` | `esp32-01` | Samakan dengan `DEVICE_ID` server bila diubah. |
| `PAKAI_SENSOR_GAS` | `true` | `false` bila sensor gas tidak dipakai. |
| `PAKAI_SENSOR_API` | `false` | **Biarkan `false` selama sensor api dicopot.** Ubah ke `true` setelah sensor api terpasang, upload ulang. |
| `GAS_MARGIN` / `FLAME_THRESHOLD` | `150` / `1500` | Ambang gas (ADC di atas baseline) dan api (ADC di bawah nilai). |
| `RELAY_ACTIVE_LOW` | `true` | `false` bila modul relay aktif-tinggi. |
| `BUZZER_PASSIVE` | `true` | `false` untuk buzzer aktif. |

### Pin

| Komponen | Kaki | Sambung ke |
| --- | --- | --- |
| MQ-2 | VCC / GND | VIN (5 V) / GND |
| MQ-2 | AO | Pembagi 10k seri + 20k ke GND, titik tengah ke **GPIO 34** |
| KY-026 | VCC (+) / GND | 3V3 / GND |
| KY-026 | AO | **GPIO 32** |
| Buzzer pasif | VCC / GND / I/O | 3V3 / GND / **GPIO 25** |
| Relay 1 channel | VCC / GND / IN | VIN (5 V) / GND / **GPIO 27** |
| LED bawaan | — | **GPIO 2** |

- Keluaran AO MQ-2 bisa 5 V; ESP32 hanya tahan 3,3 V — wajib pembagi tegangan.
- **Relay = katup gas.** Relay menyala = katup terbuka (`RELAY_ACTIVE_LOW = true`). Saat solenoid valve dipasang, hubungkan catu daya valve (sesuai tegangan valve, bisa lewat step-down) dan kontak relay di **COM–NO**. Posisi katup fisik tidak diukur; dashboard menampilkan perintah relay.
- Jauhkan relay/kontak dari gas bocor dan jangan menyambungkan listrik PLN ke prototipe ini.

### Upload dari Arduino IDE

1. Preferences → Additional boards manager URLs: `https://espressif.github.io/arduino-esp32/package_esp32_index.json`.
2. Boards Manager → pasang **esp32 by Espressif Systems 4.0.0**.
3. Buka `firmware/deteksi_gas_web/deteksi_gas_web.ino`, pilih board **DOIT ESP32 DEVKIT V1** dan port COM, lalu **Upload** (jika berhenti di `Connecting...`, tahan tombol **BOOT**).
4. Setelah upload, atur Wi-Fi & `KUNCI_ALAT` lewat hotspot `LPG-Guard-Setup` seperti bagian di atas — tidak perlu compile ulang.

### Serial Monitor (115200 baud)

| Tombol | Fungsi |
| --- | --- |
| `m` | Matikan / nyalakan lagi buzzer saat bahaya. |
| `b` | Kalibrasi ulang baseline gas (saat aman & selesai pemanasan). |
| `t` | Tes buzzer 1,5 detik. |
| `w` | Buka mode atur Wi-Fi. |
| `h` | Bantuan. |

## Menjalankan lokal dengan ESP32 asli

1. Salin `.env.example` menjadi `backend/.env`, isi `KUNCI_ALAT` (min 16 karakter), `LIVE_OPERATOR_PASSWORD` (min 6 karakter), opsional `LIVE_VIEWER_PASSWORD`.
2. Jalankan `npm start`. Terminal menampilkan alamat lokal dan alamat LAN, mis. `http://192.168.1.20:8787`.
3. Di dashboard buka **Perangkat → Ganti Wi-Fi ESP32**, lalu di halaman hotspot isi alamat server `http://192.168.1.20:8787` dan `KUNCI_ALAT` yang sama. Untuk kembali ke Render, ulangi dan isi `https://lpg-guard.onrender.com`.

## Deploy ke Render

Layanan Render yang ada (`lpg-guard.onrender.com`) cukup di-push dari branch `main`:

- Runtime Node.js >= 22.13, Build `npm install` (tanpa dependensi), Start `npm start`, Health check `/healthz`.
- Environment:
  - `KUNCI_ALAT` (wajib, min 16 karakter, sama dengan yang dimasukkan di mode setup Wi-Fi)
  - `LIVE_OPERATOR_PASSWORD` (wajib, min 6 karakter; fallback lama `PASSWORD_ADMIN` didukung). Untuk sandi yang mudah diingat, tambah/ubah variabel ini di Render → Environment, misalnya `lpg12345`, lalu Save Changes (service restart otomatis).
  - `LIVE_VIEWER_PASSWORD` (opsional)
  - `ORIGIN=https://lpg-guard.onrender.com` (opsional)
  - `LOCATION` (opsional, default `Rumah Idaman`), `DEVICE_ID` (opsional, default `esp32-01`)
  - `DATABASE_URL`, `MODE`, `RENDER`, `PORT` dari konfigurasi lama boleh dibiarkan; server baru tidak membutuhkannya.
- Data live disimpan di `backend/state/live.json` (di Render free bersifat sementara: riwayat hilang saat restart/redeploy, dashboard langsung jalan lagi). Sesi login disimpan di memori sehingga perlu login ulang setelah restart.

## Tes

```powershell
npm test
```

16 tes backend mencakup login/role, keamanan kunci alat, validasi telemetri, sensor api nonaktif, alur bahaya → matikan buzzer → pulih otomatis, kontrol katup, perangkat offline, timeout perintah, pencatatan insiden (durasi, puncak, mute, reboot), perintah `wifi_setup`, SSE, penyimpanan setelah restart, dan mode demo.

## Dokumen lain

- [docs/PANDUAN_ALAT.md](docs/PANDUAN_ALAT.md) — wiring, upload Arduino IDE, mode Wi-Fi, troubleshooting.
- [docs/ARSITEKTUR.md](docs/ARSITEKTUR.md) — alur data, protokol telemetri/perintah, API, struktur data.

## Batas prototipe

Ini prototipe tugas, bukan alat keselamatan bersertifikat. Posisi katup fisik tidak diukur (hanya perintah relay), sensor belum dikalibrasi ke satuan ppm, dan instalasi solenoid valve/listrik harus dilakukan dengan aman. Jangan mengandalkan alat ini untuk keselamatan nyawa.
