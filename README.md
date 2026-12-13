# LPG Guard

Sistem deteksi dini gas dan api berbasis IoT. Tugas besar Pemrograman IoT, Kelompok 10.

ESP32 membaca sensor gas MQ-2 dan sensor api KY-026. Saat ada bahaya, alat membunyikan buzzer dan relay memerintahkan katup menutup, tanpa menunggu internet. Dashboard menampilkan data, riwayat, dan kontrol katup.

**Dashboard:** https://lpg-guard.onrender.com. Server gratis tidur saat sepi, jadi pembukaan pertama bisa butuh sekitar satu menit.

| Akun | Kata sandi | Akses |
|---|---|---|
| `operator` | `operator-demo` | Melihat dan mengontrol katup |
| `pemantau` | `pemantau-demo` | Melihat saja |

Sandi ini sementara dan mudah ditebak. Ganti sebelum dipakai di luar tes.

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

## Server

Render menjalankan `npm install` lalu `npm start` setiap ada commit di `main`. Health check tersedia di `/healthz`.

| Variabel | Wajib | Isi |
|---|---|---|
| `DATABASE_URL` | Ya | Alamat Neon |
| `KUNCI_ALAT` | Ya | Minimal 16 karakter, sama dengan di `.ino` |
| `LIVE_OPERATOR_PASSWORD` | Tidak | Pengganti `operator-demo`, minimal 12 karakter |
| `LIVE_VIEWER_PASSWORD` | Tidak | Pengganti `pemantau-demo`, minimal 12 karakter |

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
