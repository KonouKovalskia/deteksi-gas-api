> **Versi 2.4** — alarm gas/api terkunci sampai diakui operator, pengaturan sensor dari HP (mode relatif/absolut, ambang, hysteresis, waktu pemulihan, pola buzzer), antrean insiden offline, riwayat hingga 500 insiden, Wi-Fi setup berpassword, dan OTA bertanda tangan. Panduan langkah demi langkah ada di [MULAI.md](MULAI.md); ringkasan di bawah sudah diselaraskan untuk 2.4.

# LPG Guard

Sistem deteksi dini gas dan api berbasis ESP32 untuk tugas Pemrograman Platform IoT. Sensor gas MQ-2 dan sensor api KY-026 (plug-and-play) dibaca langsung oleh ESP32; saat bahaya, buzzer berbunyi cepat *tititititi* untuk gas dan panjang *tiiitt tiiitt* untuk api, relay menutup katup gas, dan dashboard web menampilkan peringatan dengan gauge speedometer serta notifikasi push ke HP Android/iPhone.

- Dashboard online: **https://lpg-guard.onrender.com**
- Repo: **https://github.com/KonouKovalskia/deteksi-gas-api**
- Firmware: **Arduino IDE** — `firmware/deteksi_gas_web/deteksi_gas_web.ino` (board DOIT ESP32 DEVKIT V1, core *esp32 by Espressif Systems 4.0.0*, tanpa library tambahan)

## Alur kerja singkat

| Kondisi | Yang terjadi |
| --- | --- |
| Gas atau api terdeteksi | Status **BAHAYA** (merah), buzzer berbunyi *tititititi* (gas) atau *tiiitt tiiitt* (api), katup gas menutup otomatis dan tetap tertutup, insiden & kejadian tercatat. |
| Operator menekan **Matikan Buzzer** | Buzzer langsung berhenti dan alarm diakui. Status bahaya tetap sampai sensor pulih; insiden tetap tercatat. Sumber bahaya baru memicu buzzer lagi. |
| Gas dan api sudah hilang | Status sensor pulih dan waktu selesai insiden dicatat, tetapi pada v2.4 **buzzer tetap berbunyi sampai diakui manual** dan **katup tetap tertutup sampai dibuka operator** (tidak ada buka otomatis). |
| Perangkat terputus | Status **TERPUTUS**, data terakhir ditandai, tombol kontrol dinonaktifkan. Alarm lokal di ESP32 tetap jalan tanpa internet. |
| Belum pernah diatur Wi-Fi | ESP32 membuka hotspot **`LPG-Guard-Setup`** dengan sandi acak (tampil di Serial Monitor 115200 dengan mengirim `?`). Atur Wi-Fi + `KUNCI_ALAT` dari HP lewat halaman setup yang biasanya terbuka otomatis di `http://lpg.guard` (cadangan `http://192.168.4.1`). |
| Wi-Fi utama tidak tersedia | ESP32 otomatis mencoba Wi-Fi cadangan (mis. hotspot HP saat presentasi vs Wi-Fi rumah), lalu membuka hotspot setup bila keduanya gagal. |

## Struktur folder

```
LPG GUARD/
├─ backend/
│  ├─ src/            server.js, store.js, simulator.js, push.js, errors.js
│  └─ test/           server.test.js (tes otomatis)
├─ dashboard/         dashboard web (HTML/CSS/JS + font lokal, tanpa build step),
│                     sw.js (service worker push), manifest & ikon PWA PNG
├─ firmware/
│  └─ deteksi_gas_web/  deteksi_gas_web.ino, setup_page.h (halaman hotspot)
├─ docs/              PANDUAN_ALAT.md, ARSITEKTUR.md
├─ README.md
├─ .env.example       contoh konfigurasi server lokal
├─ Demo-LPG-Guard.cmd klik dua kali untuk demo lokal Windows
├─ package.json       scripts: start, demo, test; dependensi web-push
└─ server.js          pintu masuk server
```

## Cara menghubungkan ESP32 ke Wi-Fi (tanpa laptop)

Firmware v2.4 punya mode pengaturan mandiri dengan halaman setup bergaya dashboard (font Plus Jakarta Sans & Barlow Condensed di-embed, logo baru). Hotspot setup **`LPG-Guard-Setup`** dilindungi sandi WPA2 acak yang disimpan di NVS (`lpg/apPass`); kirim `?` di Serial Monitor 115200 untuk menampilkannya (`SETUP-PASS ...`). ESP32 menyimpan **dua profil Wi-Fi** di NVS: utama (`wifi/jaringan`) dan cadangan (`wifi/jaringan2`). Saat menyala, ESP32 mencoba Wi-Fi utama ±14 detik, lalu cadangan ±14 detik; bila keduanya gagal, hotspot setup terbuka otomatis. Menyimpan Wi-Fi baru lewat halaman setup otomatis menggeser Wi-Fi utama lama menjadi cadangan.

Hotspot **`LPG-Guard-Setup`** terbuka otomatis jika:

- Wi-Fi belum pernah diatur, atau
- Wi-Fi utama dan cadangan gagal tersambung (masing-masing ±14 detik saat menyala), atau
- `KUNCI_ALAT` ditolak server 3 kali berturut-turut, atau
- Wi-Fi putus lebih dari 60 detik, atau
- operator menekan **Perangkat → Ganti Wi-Fi ESP32** di dashboard, atau
- mengirim huruf `w` lewat Serial Monitor.

Langkah dari HP:

1. Nyalakan ESP32 lewat adaptor. Tunggu sampai hotspot **`LPG-Guard-Setup`** muncul di daftar Wi-Fi HP (bisa ±30 detik bila dua profil tersimpan sedang dicoba).
2. Sambungkan HP ke hotspot tersebut memakai **sandi setup** dari Serial Monitor (`?`). Jika muncul peringatan "tanpa internet", pilih tetap tersambung; matikan data seluler sementara bila halaman tidak terbuka.
3. Halaman setup biasanya **terbuka otomatis** (captive portal mendeteksi probe Android/iOS/Windows). Jika tidak, buka browser ke **`http://lpg.guard`** atau cadangan **`http://192.168.4.1`**.
4. Tekan **Pindai Wi-Fi sekitar**, pilih Wi-Fi rumah / **hotspot HP 2,4 GHz**, isi sandi.
5. Tempel **`KUNCI_ALAT`** dari dashboard Render (menu Environment) di kolom Kunci alat. Alamat server biarkan `https://lpg-guard.onrender.com`.
6. Tekan **Simpan & sambungkan**. ESP32 restart sendiri, menyambung ke Wi-Fi, lalu muncul **Online** di dashboard.

Pengaturan tersimpan di memori ESP32 (NVS), jadi setelah ini alat cukup memakai adaptor. Cocok untuk presentasi: simpan hotspot HP sebagai Wi-Fi utama (mis. `Iq jongkok`) dan Wi-Fi rumah sebagai cadangan (`Rumah idaman`); saat dibawa ke luar, cukup nyalakan hotspot HP dan daya ESP32—tanpa upload ulang. Untuk pindah Wi-Fi kapan saja, ulangi lewat tombol **Ganti Wi-Fi ESP32** di halaman Perangkat.

> Catatan keamanan: hotspot setup tidak memakai sandi dan hanya aktif saat pengaturan (maksimal 5 menit bila dipicu dari dashboard). Jangan mengganti Wi-Fi saat bahaya aktif.

## Coba dashboard lokal tanpa alat (mode demo)

Butuh Node.js 22.13 atau lebih baru. Jalankan sekali `npm ci` (dependensi `web-push` dan `pg`), lalu:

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
- **Desain** mengikuti bahasa visual referensi: font *Plus Jakarta Sans*, *Barlow Condensed*, *DM Mono*; logo perisai-flame LPG Guard baru; tema gelap dan **tema terang**; **8 palet warna** (Segar, Senja, Samudra, Lavender, Matcha, Neon, Karamel, Es) yang mengubah aksen, warna ikon, angka tile (`SIAP`, `BUKA`, dll), gauge, warna permukaan, chart, dan tombol FAB — bisa dipilih di Info atau di bagian bawah Kontrol cepat; kartu radius 28px; hero dengan **aurora bernapas** dan teks status besar; sidebar desktop dan dock mobile sederhana dengan indikator bulat yang meluncur halus.
- **Monitor** — hero status besar dengan transisi halus (AMAN / BAHAYA / ALARM TERSIMPAN / PEMANASAN / TERPUTUS), teks status fun *“Zona aman · LPG Guard berjaga”*, banner peringatan kontekstual, kartu ringkasan 4 tile (buzzer, katup, gas, api), **gauge speedometer Gas & Api** (jarum, busur zona aman/hati-hati/bahaya, penanda ambang, angka digital), grafik dengan kontrol **Sensor** (Gas/Api) dan **Rentang** (1 mnt, 5 mnt, 15 mnt, 1 jam, 6 jam, 24 jam) yang tombolnya bulat penuh + tooltip & statistik, kartu katup gas, kejadian terbaru, dan pintasan. Rentang panjang memakai arsip agregat per menit di server (sampel mentah 15 menit terakhir + bucket hingga 24 jam, di-downsample agar ringan).
- **Notifikasi (ikon lonceng)** — panel notifikasi berisi update terbaru: siapa yang mematikan/menyalakan buzzer atau katup (mis. *“oleh operator melalui dashboard”*), alarm, perangkat online/offline; titik merah penanda belum dibaca; tombol **Bagikan status** (Web Share/clipboard) dan **Semua riwayat**.
- **Riwayat** — **Kejadian** (cari, filter jenis & waktu) dan **Insiden** (hingga 500 insiden; kartu episode bahaya dengan ID, perangkat, pemicu, durasi, puncak ADC, status buzzer, waktu pengakuan, sumber offline/sensor; ketuk untuk detail). Ekspor CSV memuat seluruh riwayat.
- **Perangkat** — panduan Wi-Fi (hotspot HP 2,4 GHz, `lpg.guard`, sandi setup via Serial `?`), tombol **Ganti Wi-Fi ESP32**, info ESP32 (firmware/build, uptime, IP, SSID, RSSI, **status relay ON/OFF**), **Pengaturan perangkat dari HP** (mode relatif/absolut, margin gas, hysteresis, waktu pemulihan, ambang api, pola bunyi, kirim data, baseline manual, pratinjau & ACK ESP32, **OTA firmware bertanda tangan**), **Tes buzzer** & **Kalibrasi ulang gas**, perintah terakhir, dan diagnostik.
- **Info** — profil & keluar, tema Gelap/Terang, palet warna, suara peringatan browser (pola gas/api, tidak memengaruhi buzzer fisik), **Notifikasi HP** (aktifkan / kirim uji / matikan untuk Android & iPhone), ekspor CSV, panduan perilaku alarm, dan peta pin.

## Notifikasi HP (Web Push Android & iPhone)

Kartu **Notifikasi HP** ada di halaman **Info** (butuh HTTPS; dashboard Render sudah HTTPS).

- **Android (Chrome/Edge):** buka dashboard → Info → **Aktifkan di HP ini** → izinkan notifikasi → tekan **Kirim notif uji**.
- **iPhone/iPad (iOS 16.4+):** wajib dipasang dulu sebagai PWA: buka di **Safari** → tombol **Bagikan** → **Tambah ke Layar Utama** → buka ikon **LPG Guard** dari Layar Utama → Info → **Aktifkan di HP ini**.
- Notifikasi yang dikirim: bahaya gas/api (prioritas tinggi + getar), kondisi aman kembali, buzzer dimatikan/dinyalakan, katup manual, kalibrasi, perintah gagal, perangkat terputus/menyala ulang. Event rutin seperti pemanasan dan auto-valve tidak dikirim agar tidak berisik.
- Server membuat kunci VAPID otomatis dan menyimpannya di `backend/state/push.json` bersama daftar langganan. Di Render free state bersifat sementara; **setiap kali dashboard dibuka, browser otomatis menyinkronkan ulang langganan** (dan membuat ulang langganan bila kunci VAPID berubah).
- Untuk kunci VAPID yang tetap stabil antar-restart, isi env `LIVE_VAPID_PUBLIC`, `LIVE_VAPID_PRIVATE`, dan opsional `LIVE_VAPID_SUBJECT` (mis. `mailto:emailkamu@example.com`). Bila mengubah kunci, matikan lalu aktifkan ulang notifikasi di HP bila perlu.
- Service worker ada di `dashboard/sw.js`; ikon PWA PNG (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) dan manifest sudah disiapkan.
- **Kontrol cepat (FAB)** — di desktop berada di paling bawah sidebar, di mobile menjadi tombol tengah dock. Saat bahaya langsung menjadi **Matikan Buzzer** (merah berdenyut); saat aman membuka bottom sheet berisi aksi kontrol, tes, kalibrasi, Wi-Fi, dan pemilih palet warna.
- **Peran** — `pemantau` hanya melihat; semua kontrol dinonaktifkan dan ditolak server.

## Firmware ESP32

File: `firmware/deteksi_gas_web/deteksi_gas_web.ino` (+ `setup_page.h`)  
Board: **DOIT ESP32 DEVKIT V1** — FQBN `esp32:esp32:esp32doit-devkit-v1`  
Core: **esp32 by Espressif Systems 4.0.0** — tidak perlu library tambahan.

### Perilaku

- **Buzzer:** gas = pola cepat *tititititi* (2200 Hz, nyala 80 ms / jeda 80 ms); api = pola panjang *tiiitt tiiitt* (3200 Hz, nyala 650 ms / jeda 350 ms); tes buzzer = pola gas 1,5 detik. Suara browser mengikuti pola yang sama.
- **Pemanasan:** sensor gas 60 detik di udara bersih. Baseline disimpan di NVS; kalibrasi ulang lewat dashboard atau tombol serial `b` di udara bersih.
- **Ambang gas:** default **mode relatif `+150 ADC`** di atas baseline (hysteresis 30 ADC, pemulihan 3 detik) dan dapat diubah dari HP: mode relatif/absolut, margin, hysteresis, waktu pemulihan. UI menampilkan `ADC`, `baseline`, `delta`, dan ambang efektif. Bila `+150` memicu alarm palsu berulang, evaluasi `+200` berdasarkan data pengukuran; jangan menaikkan ambang hanya untuk menutupi wiring/daya yang buruk.
- **Ambang api (plug-and-play):** alarm jika `ADC < 1500` (default; hysteresis 150, pemulihan 1000 ms; dapat diubah dari HP), berhenti setelah 1 detik stabil. `PAKAI_SENSOR_API` default `true`; fungsi `bacaApi()` memakai pull-up internal untuk mendeteksi sensor yang dicopot—pin melayang dibaca aman `4095` sehingga tidak alarm palsu. KY-026 bisa dipasang/dicopot kapan saja tanpa upload ulang.
- **Alarm terkunci (v2.4):** buzzer berbunyi sampai operator menekan **Matikan Buzzer** atau mengirim `m` via Serial; sensor yang pulih tidak otomatis membisukan buzzer. Bit alarm belum diakui disimpan di NVS (`lpg/alarm`) dan dipulihkan saat restart. Sumber bahaya baru setelah mute membunyikan buzzer lagi. Insiden tetap dicatat saat dimute.
- **Katup fail-safe (v2.4):** relay diperintahkan tertutup saat boot, selama pemanasan, saat bahaya, dan selama alarm belum diakui; setelah sensor pulih katup **tetap tertutup sampai operator membuka manual** (tidak ada buka otomatis). Mute tidak membuka katup. Status relay bukan umpan balik posisi mekanis katup.
- **Antrean insiden offline:** hingga 8 insiden yang selesai saat server tidak terjangkau disimpan di NVS (`lpg/incq`, `lpg/incSeq`) dengan ID unik, waktu epoch/perkiraan, puncak delta gas, api terendah, status buzzer/katup; dikirim otomatis saat koneksi pulih dan dideduplikasi server.
- **OTA bertanda tangan:** build dinaikkan per rilis; `tools/release.mjs` menandatangani paket `.lpg` dengan ECDSA P-256 (kunci privat di `~/.lpg-guard/signing.pem`, di luar repo). ESP32 memeriksa versi, SHA-256, dan tanda tangan sebelum berpindah slot OTA, dengan boot trial dan rollback bila didukung bootloader (default core 3.3.7 mendukung).
- **Kirim data:** tiap ±1 detik dan langsung saat ada perubahan penting (bahaya, mute, katup, ack perintah). Perintah dari dashboard dikonfirmasi ulang (ack) sehingga status tombol akurat. Telemetri menyertakan `relayNyala` (status relay fisik) agar dashboard bisa menampilkan Relay ON/OFF.
- **Relay fail-safe:** dengan `RELAY_ACTIVE_LOW = true`, relay menyala (`LOW`) = katup terbuka; saat katup ditutup relay otomatis OFF (LED relay mati/tidak ada suara). Itu **normal dan disengaja**—solenoid valve NC (normally closed) justru tertutup saat tidak diberi daya. Jika modul relay aktif-tinggi, ubah `RELAY_ACTIVE_LOW = false`.
- **Lokal:** alarm, buzzer, relay, dan LED tetap bekerja walau Wi-Fi/server mati.

### Konfigurasi di bagian atas `.ino`

| Konstanta | Default | Keterangan |
| --- | --- | --- |
| `WIFI_SSID`, `WIFI_PASSWORD` | kosong | Cadangan; nilai dari mode setup Wi-Fi (NVS) diprioritaskan. |
| `SERVER_URL` | `https://lpg-guard.onrender.com` | Bisa diubah lewat halaman setup Wi-Fi; untuk uji lokal isi `http://IP-laptop:8787`. |
| `KUNCI_ALAT` | placeholder | Cadangan; bisa diisi lewat halaman setup Wi-Fi (disimpan di NVS). Harus sama dengan server/Render. |
| `ID_ALAT` | `esp32-01` | Samakan dengan `DEVICE_ID` server bila diubah. |
| `PAKAI_SENSOR_GAS` | `true` | `false` bila sensor gas tidak dipakai. |
| `PAKAI_SENSOR_API` | `true` | Plug-and-play; biarkan `true`. Sensor KY-026 yang dicopot terbaca aman `4095` berkat pengecekan pull-up di `bacaApi()`. |
| `GAS_MARGIN` / `FLAME_THRESHOLD` | `150` / `1500` | Default v2.4: margin relatif gas (ADC di atas baseline) dan ambang api (ADC di bawah nilai); tersimpan di NVS `lpg/cfg1` setelah diubah dari HP. |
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
- **Relay = katup gas.** Relay menyala = katup terbuka (`RELAY_ACTIVE_LOW = true`); katup ditutup = relay OFF (fail-safe untuk solenoid NC). Sejak v2.4 relay tertutup saat boot dan setelah alarm; operator membuka manual setelah verifikasi. Saat solenoid valve dipasang, hubungkan catu daya valve terpisah + step-down (sesuai tegangan valve; disarankan dioda flyback pada kumparan) dan kontak relay di **COM–NO**. Posisi katup fisik tidak diukur; dashboard menampilkan perintah relay dan status `relayNyala` dari ESP32.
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

- Runtime Node.js >= 22.13, Build `npm ci` (dependensi `web-push` dan `pg`), Start `npm start`, Health check `/healthz` (melaporkan mode `persistence`: `postgres` bila `DATABASE_URL`/`DATABASE_URL_UNPOOLED` aktif, atau `file`).
- Environment:
  - `KUNCI_ALAT` (wajib, min 16 karakter, sama dengan yang dimasukkan di mode setup Wi-Fi)
  - `LIVE_OPERATOR_PASSWORD` (wajib, min 6 karakter; fallback lama `PASSWORD_ADMIN` didukung). Untuk sandi yang mudah diingat, tambah/ubah variabel ini di Render → Environment, misalnya `lpg12345`, lalu Save Changes (service restart otomatis).
  - `LIVE_VIEWER_PASSWORD` (opsional)
  - `ORIGIN=https://lpg-guard.onrender.com` (opsional)
  - `LOCATION` (opsional, default `Rumah Idaman`), `DEVICE_ID` (opsional, default `esp32-01`)
  - `LIVE_VAPID_PUBLIC`, `LIVE_VAPID_PRIVATE`, `LIVE_VAPID_SUBJECT` (opsional; bila kosong server membuat kunci VAPID otomatis dan menyimpannya di `backend/state/push.json`)
  - `DATABASE_URL` / `DATABASE_URL_UNPOOLED` (opsional; bila menunjuk Postgres/Neon yang aktif, insiden/kejadian/antrean pengakuan disimpan ke tabel `lpg_guard_state` sehingga tahan redeploy Render)
  - `OTA_PUBLIC_KEY` (opsional; fallback kunci publik pemilik sudah tertanam di `backend/src/ota-public.js`, private key hanya di `~/.lpg-guard/signing.pem` dan tidak pernah di-commit)
  - `DATA_DIR` (opsional; default `backend/state`), `MODE`, `RENDER`, `PORT` dari konfigurasi lama boleh dibiarkan.
- Data live disimpan di `backend/state/live.json` dan data push di `backend/state/push.json` (di Render free bersifat sementara). Bila database eksternal tidak tersedia, riwayat dan langganan push dapat hilang saat restart/redeploy; dashboard langsung jalan lagi, langganan push tersinkron otomatis ketika dashboard dibuka di HP. Sesi login disimpan di memori sehingga perlu login ulang setelah restart.

## Tes

```powershell
npm test
```

26 tes backend mencakup login/role, keamanan kunci alat, validasi telemetri, kompatibilitas firmware lama, alur bahaya/mute/pulih, kontrol katup, perangkat offline, timeout perintah, pencatatan insiden (durasi, puncak, mute, reboot, pengakuan), `wifi_setup`, SSE, persistensi file & cloud, mode demo, notifikasi push, rentang grafik panjang, validasi konfigurasi/OTA, antrean insiden offline + deduplikasi, dan endpoint riwayat insiden. Ditambah simulasi keputusan sensor (`python backend/test/sensor.py`) dan simulasi logika alarm C++ (`backend/test/alarm.cpp`).

## Dokumen lain

- [docs/PANDUAN_ALAT.md](docs/PANDUAN_ALAT.md) — wiring, upload Arduino IDE, mode Wi-Fi, troubleshooting.
- [docs/ARSITEKTUR.md](docs/ARSITEKTUR.md) — alur data, protokol telemetri/perintah, API, struktur data.

## Batas prototipe

Ini prototipe tugas, bukan alat keselamatan bersertifikat. Posisi katup fisik tidak diukur (hanya perintah relay), sensor belum dikalibrasi ke satuan ppm, dan instalasi solenoid valve/listrik harus dilakukan dengan aman. Jangan mengandalkan alat ini untuk keselamatan nyawa.
