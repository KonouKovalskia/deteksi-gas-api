# LPG Guard

Sistem deteksi dini gas dan api berbasis IoT. Tugas besar Pemrograman IoT, Kelompok 10.

ESP32 membaca sensor gas MQ-2 dan sensor api KY-026. Saat ada bahaya, alat membunyikan buzzer dan relay memerintahkan katup menutup, tanpa menunggu internet. Dashboard menampilkan data, riwayat, dan kontrol katup.

**Dashboard:** https://lpg-guard.onrender.com. Server gratis tidur saat sepi, jadi pembukaan pertama bisa butuh sekitar satu menit.

| Akun | Kata sandi | Akses |
|---|---|---|
| `operator` | `LIVE_OPERATOR_PASSWORD` atau `PASSWORD_ADMIN` (lama) | Melihat dan mengontrol katup |
| `pemantau` | `LIVE_VIEWER_PASSWORD` (jika dikonfigurasi) | Melihat saja |

Akun demo hanya untuk uji lokal. Kata sandi live diatur secara privat di Render dan tidak disimpan di repo.

> Alat belum dites dengan perangkat keras asli. Ini prototipe tugas, bukan alat keselamatan. Jangan dipasang ke instalasi LPG. Dashboard menampilkan perintah relay, bukan posisi katup yang diukur.

## Cara kerja

```
ESP32 --Wi-Fi (HTTPS)---------> Server (Render) --> Dashboard
  \----USB--> Chrome laptop --/      |
                                     +--> Cadangan (Neon)
```

- **Wi-Fi:** ESP32 mengirim data langsung ke server tiap 2 detik.
- **USB:** kalau tidak ada Wi-Fi di dekat alat, Chrome di laptop meneruskan data dan perintah katup.
- **Katup:** bisa ditutup dari dashboard. Reset alarm membuka katup lagi dan ditolak selama gas atau api masih terdeteksi.

## Pasang ke ESP32

Pilihan firmware **monitor meja** (`firmware/deteksi_gas_monitor`) tersedia untuk membaca ADC asli sebelum kalibrasi. Pada mode ini status sensor belum diketahui, kontrol remote ditolak, dan tidak ada alarm gas/api otomatis. Lihat [panduan monitor](docs/esp32-bench-monitor.md). Firmware [detektor prototipe](docs/esp32-bench-detector.md) menambahkan alarm gas/api, gangguan sensor, dan notifikasi tanpa mengaktifkan katup. Firmware `deteksi_gas_web` lama tetap didukung untuk kompatibilitas; gunakan detektor prototipe untuk uji meja.

Rangkaian, langkah upload, daftar tes, dan solusi masalah ada di [LANJUT.md](LANJUT.md). Ringkasnya:

1. Buka `firmware/deteksi_gas_web/deteksi_gas_web.ino` di Arduino IDE dengan paket **esp32 by Espressif Systems** 4.0.0. Tidak perlu library tambahan.
2. Isi `KUNCI_ALAT`. Minta kuncinya lewat chat pribadi dan jangan commit berkas yang sudah berisi kunci.
3. Isi `WIFI_SSID` dan `WIFI_PASSWORD`, atau kosongkan lalu atur dari dashboard.
4. Pilih board **DOIT ESP32 DEVKIT V1**, lalu upload.
5. Tunggu pemanasan sensor 60 detik di udara bersih.

## Pakai kabel USB

Buka dashboard di Chrome atau Edge di laptop, masuk sebagai `operator`, lalu buka **Perangkat → USB dan Wi-Fi**. Tutup Serial Monitor dulu.

- **Data lewat USB:** pilih port dan sambungkan. Tab harus tetap terbuka dan laptop tetap butuh internet. Kalau ESP32 sedang berhasil mengirim lewat Wi-Fi, data USB tidak dipakai.
- **Atur Wi-Fi:** nama dan sandi dikirim lewat kabel dan disimpan di ESP32, tanpa melewati server. Isinya menggantikan `WIFI_SSID` di `.ino`.

Membuka port bisa memulai ulang ESP32. Alarm yang aktif hilang dan katup terbuka lagi, jadi jangan menyambungkan USB saat ada bahaya.

## Coba tanpa alat

Butuh Node.js 22.13 atau lebih baru. Simpan `KUNCI_ALAT` (minimal 16 karakter, bebas untuk percobaan) di `.env.local`, lalu jalankan di dua terminal:

    npm install
    npm start

    npm run simulasi

Buka http://127.0.0.1:8787. Simulasi ini berpura-pura menjadi ESP32. Server di laptop tidak menyentuh Neon, tetapi data simulasi tetap bukan hasil pengujian.

`npm run demo` menjalankan demo dengan skenario uji buatan Fijar. `npm test` menjalankan tes server.

Jalankan `npm run simulasi` hanya terhadap server lokal terpisah dari alat asli. Jangan mengirim data simulasi ke dashboard live yang sedang menerima telemetri perangkat asli.

## Server

Render menjalankan `npm install` lalu `npm start` setiap ada commit di `main`. Health check tersedia di `/healthz`.

| Variabel | Wajib | Isi |
|---|---|---|
| `DATABASE_URL` | Ya | Alamat Neon |
| `KUNCI_ALAT` | Ya | Minimal 16 karakter, sama dengan di `.ino` |
| `LIVE_OPERATOR_PASSWORD` | Ya, atau `PASSWORD_ADMIN` | Sandi akun `operator`, minimal 12 karakter; diprioritaskan bila keduanya terisi |
| `PASSWORD_ADMIN` | Alternatif lama | Dipakai untuk akun `operator` jika `LIVE_OPERATOR_PASSWORD` kosong |
| `LIVE_VIEWER_PASSWORD` | Tidak | Sandi akun `pemantau`, minimal 12 karakter; berbeda dari operator |

Jangan gunakan sandi demo pada HTTPS. Nama akun tetap `operator`, bukan `admin`.

### Checklist deployment untuk pengelola Render

1. Pilih branch `main`, runtime Node.js >=22.13, build command `npm install`, start command `npm start`, dan health check path `/healthz`.
2. Pastikan `MODE=live`, `ORIGIN=https://lpg-guard.onrender.com` (tanpa garis miring akhir), `KUNCI_ALAT` sama dengan konfigurasi privat ESP32, `DATABASE_URL` valid, serta salah satu dari `LIVE_OPERATOR_PASSWORD` atau `PASSWORD_ADMIN` terisi. Jika menggunakan `LIVE_VIEWER_PASSWORD`, beri nilai kuat yang berbeda. Jangan masukkan rahasia ke GitHub. `RENDER` dan `PORT` disediakan oleh Render.
3. Untuk notifikasi, pilih minimal satu kanal dan konfigurasi secara privat: Telegram (`LIVE_TELEGRAM_TOKEN`, `LIVE_TELEGRAM_CHAT`), email (`LIVE_RESEND_API_KEY`, `LIVE_EMAIL_FROM`, `LIVE_EMAIL_TO`), atau Web Push (`LIVE_VAPID_SUBJECT`, `LIVE_VAPID_PUBLIC`, `LIVE_VAPID_PRIVATE`). Web Push juga memerlukan izin dan langganan browser pengguna. Tanpa konfigurasi kanal, banner dan riwayat tetap dapat tampil tetapi pesan eksternal tidak dikirim.
4. Deploy dan pastikan `/healthz` mengembalikan `{"ok":true,"benchMonitor":1,"benchDetector":1}`. Ini membuktikan proses HTTP dan dukungan protokol monitor, bukan koneksi ESP32. Login dengan `operator`.
5. Nyalakan perangkat meja yang sudah diberi konfigurasi Wi-Fi dan kunci alat. Buka dashboard, pastikan sumber ESP32, status terhubung, timestamp dan angka ADC diperbarui. Monitor-only hanya menunjukkan nilai ADC; setelah firmware alarm yang sesuai mengirim status deteksi, server otomatis memperbarui insiden, banner dan antrean notifikasi. Jangan gunakan api terbuka atau melepaskan gas untuk verifikasi software; tes otomatis mengirim frame virtual ke server lokal.
6. Periksa status pengiriman notifikasi dan konfirmasi penerimaan aktual pada perangkat tujuan. Render gratis dapat tidur ketika idle, dan koneksi atau gateway yang putus dapat menghambat pengiriman. Prototipe tidak boleh diandalkan sebagai alat keselamatan LPG.

### Verifikasi software

`npm test` mencakup autentikasi akun, API alat dengan kunci, monitor-only, insiden gas/api, deduplikasi, riwayat, SSE, kontrol dan notifikasi dengan gateway tiruan. Saat pengujian integrasi ini, 36 tes backend lulus di Windows/Node 22.20.0. Belum ada verifikasi fisik atau pengiriman ke penerima eksternal; lakukan pemeriksaan setelah deploy.

Notifikasi browser, email, dan Telegram opsional. Variabelnya ada di `backend/.env.example`, caranya di [docs/lpg-guard-mqtt.md](docs/lpg-guard-mqtt.md#notifikasi).

Server menyimpan data di SQLite dan mencadangkannya ke Neon beberapa detik setelah ada kejadian, tiap 5 menit saat ada data baru, dan saat server berhenti. Grafik di cadangan hanya memuat 15 menit terakhir. Kalau server mati mendadak, kejadian beberapa detik terakhir bisa hilang. Jalankan hanya satu instans.

## Mengubah dashboard

Dashboard dibuat dengan Flutter 3.50.3. Hasil build ikut disimpan di repo karena Render tidak menjalankan Flutter:

    cd dashboard
    flutter pub get --enforce-lockfile
    flutter analyze
    flutter test
    flutter build web --release --no-web-resources-cdn

Commit juga perubahan di `dashboard/build/web`.

## Isi repo

| Folder | Isi |
|---|---|
| `firmware/deteksi_gas_web` | Kode ESP32 yang dipakai |
| `firmware/lpg_guard`, `infra` | Firmware dan broker MQTT buatan Fijar, opsional |
| `backend` | Server, simulator, dan tes |
| `dashboard` | Dashboard Flutter |
| `docs` | Dokumentasi demo simulasi dan MQTT |
