# Lanjutan: tes alat Deteksi Gas dan Api

Diperbarui 13 Desember 2026. Untuk mulai tes, kirim path file ini ke Claude di sesi baru.

## Posisi sekarang

Branch `lpg-guard-fijar` sudah digabung ke `main` dan online. ESP32 → server Node.js (Render) dengan SQLite → cadangan di PostgreSQL (Neon) → dashboard Flutter. Kode ESP32 sekarang juga mendukung data dan pengaturan Wi-Fi lewat USB, jadi upload versi terbaru. Dashboard **sudah online**, alat asli **belum dites**. Langkah berikutnya: setup alat, upload kode ke ESP32, lalu jalankan tes di bawah bersama teman.

| Apa | Di mana |
|---|---|
| Dashboard | https://lpg-guard.onrender.com |
| Kode ESP32 | `Tubes/deteksi_gas_web/deteksi_gas_web.ino` (kunci asli, hanya di laptop). Salinan tanpa kunci ada di repo, `firmware/deteksi_gas_web/` |
| Kode dashboard dan server | `Tubes/dashboard-web/` |
| Repo (private, akun KonouKovalskia) | https://github.com/KonouKovalskia/deteksi-gas-api |
| Semua rahasia | `Tubes/dashboard-web/.env.local`, tidak ikut ke git |
| Database | Neon akun Konouness, project `sensor gas dan api`, branch `production` (kosong per 12 Desember) |
| Kode lama Telegram | `Tubes/deteksi_gas_telegram.ino` (berisi password WiFi dan token asli, jangan di-upload) |

## 1. Persiapan (Faiz)

- [ ] Teman mengambil `firmware/deteksi_gas_web/deteksi_gas_web.ino` dari repo. Kirim `KUNCI_ALAT` lewat chat pribadi, karena di repo sengaja dikosongkan.
- [ ] Buka dashboard beberapa menit sebelum tes. Server gratis tidur saat sepi dan butuh sekitar satu menit untuk bangun.
- [ ] Login di dashboard: `operator` / `operator-demo` untuk kontrol, `pemantau` / `pemantau-demo` untuk melihat saja. Ganti sandi ini sebelum dipakai di luar tes.

## 2. Setup alat (teman)

### Rangkaian

Disusun dari kode dan tabel komponen PPTX, belum dicocokkan dengan rakitan asli. Kalau alat sudah dirakit, cukup cocokkan. Lepas kabel USB saat memasang kabel.

| Komponen | Kaki | Sambung ke |
|---|---|---|
| MQ-2 | VCC | VIN (5 V) |
| MQ-2 | GND | GND |
| MQ-2 | AO | Resistor 10k, lalu GPIO 34 |
| Resistor 20k | dari GPIO 34 | GND |
| KY-026 | VCC (+) | 3V3 |
| KY-026 | GND | GND |
| KY-026 | AO | GPIO 32 |
| Buzzer pasif | VCC | 3V3 |
| Buzzer pasif | GND | GND |
| Buzzer pasif | I/O | GPIO 25 |
| Relay 1 channel 5 V | VCC | VIN (5 V) |
| Relay 1 channel 5 V | GND | GND |
| Relay 1 channel 5 V | IN | GPIO 27 |
| LED | bawaan board | GPIO 2, tanpa kabel |

- AO MQ-2 jangan langsung ke GPIO 34. Keluarannya bisa 5 V, sedangkan ESP32 hanya tahan 3,3 V.
- Pakai kaki AO, bukan DO. Semua GND harus tersambung jadi satu.
- Relay menyala berarti valve terbuka. Kalau memakai beban untuk simulasi valve, pasang di COM dan NO, dan pakai beban tegangan rendah, bukan listrik PLN.
- Jauhkan relay dari gas, karena kontaknya bisa memercikkan api.

### Arduino IDE

- [ ] Pasang Arduino IDE 2 dari https://www.arduino.cc/en/software.
- [ ] Buka Preferences, isi Additional boards manager URLs dengan `https://espressif.github.io/arduino-esp32/package_esp32_index.json`.
- [ ] Buka Boards Manager, cari `esp32`, lalu pasang **esp32 by Espressif Systems** versi 4.0.0, versi yang sudah dicoba compile.
- [ ] Taruh `deteksi_gas_web.ino` di folder bernama `deteksi_gas_web`, lalu buka dari Arduino IDE. Tidak perlu library tambahan.

### Upload

- [ ] Isi `KUNCI_ALAT` dengan kunci dari Faiz. Jangan commit berkas yang sudah diisi.
- [ ] Isi `WIFI_SSID` dan `WIFI_PASSWORD`, atau atur nanti dari dashboard di Perangkat → USB dan Wi-Fi. Wi-Fi harus 2,4 GHz tanpa halaman login, hotspot HP paling aman. Di iPhone, nyalakan Maximize Compatibility.
- [ ] Colok ESP32 dengan kabel USB data. Pilih board **DOIT ESP32 DEVKIT V1** dan port-nya, lalu klik Upload.
- [ ] Kalau berhenti di `Connecting...`, tahan tombol BOOT di board sampai upload mulai.
- [ ] Buka Serial Monitor di 115200 baud.
- [ ] Nyalakan di udara bersih dan tunggu 60 detik sampai muncul `Sistem siap. Baseline gas: ...`. Catat angkanya.
- [ ] Pastikan dashboard berubah jadi online.

## 3. Daftar tes

Untuk gas, pakai sedikit gas korek tanpa dinyalakan, di ruangan berventilasi dan jauh dari api. Lakukan tes api terpisah, setelah gasnya hilang.

| No | Tes | Hasil yang diharapkan | Hasil asli |
|---|---|---|---|
| 1 | Normal | Dashboard "Tidak ada alarm aktif", katup terbuka | |
| 2 | Gas | Buzzer putus-putus, relay menutup, dashboard "Indikasi gas terdeteksi" | |
| 3 | Reset saat gas masih ada | Ditolak | |
| 4 | Reset setelah aman | Alarm mati, valve terbuka lagi | |
| 5 | Api | Buzzer terus-menerus, relay menutup, dashboard "Api terdeteksi" | |
| 6 | Tutup valve dari dashboard | Relay menutup tanpa alarm | |
| 7 | Buka valve dari dashboard | Relay membuka lagi | |
| 8 | Tanpa USB di dashboard, WiFi dimatikan, lalu beri gas | Buzzer dan relay tetap bekerja, dashboard "ESP32 terputus" setelah 15 detik | |
| 9 | WiFi dimatikan, Serial Monitor ditutup, lalu sambungkan USB dari dashboard di Chrome | Data masuk lagi dan tutup/buka valve bekerja | |
| 10 | Atur Wi-Fi dari dashboard, lalu pindah ke adaptor | Alat online tanpa laptop | |

Di Serial Monitor, `r` untuk reset dan `b` untuk kalibrasi ulang di udara bersih.

Untuk tiap tes, simpan:

- [ ] Foto atau video alat
- [ ] Screenshot Serial Monitor, terutama angka `Gas`, `naik`, dan `Api`
- [ ] Screenshot dashboard

## 4. Kalau bermasalah

| Gejala | Yang dicek |
|---|---|
| `Gagal kirim ke server, kode 401` | `KUNCI_ALAT` di `.ino` tidak sama dengan di Render |
| `kode 404` | `SERVER_URL` salah |
| Kode minus | Server baru bangun atau internet putus. Tunggu satu menit |
| `Mencoba WiFi lagi...` terus | Nama atau password WiFi salah, atau WiFi 5 GHz |
| Port tidak muncul | Ganti kabel USB (harus kabel data), lalu pasang driver CP210x atau CH340 sesuai chip di board |
| Angka gas 0 atau 4095 terus | Cek kabel AO dan resistor 10k/20k MQ-2 |
| Api selalu terdeteksi | Cek kabel AO KY-026, dan jauhkan dari sinar matahari atau lampu terang |
| Relay tidak pernah lepas | Modul 5 V kadang tidak membaca 3,3 V dari ESP32 sebagai mati. Kirim foto modulnya ke Claude |
| Relay terbalik | Ubah `RELAY_ACTIVE_LOW` (sekarang `true`) |
| Buzzer diam atau bunyi terus | Cek `BUZZER_PASSIVE` (`true`) dan `BUZZER_ACTIVE_LOW` (`false`) |
| Alarm gas terlalu sensitif | Naikkan `GAS_MARGIN` (150). Turunkan kalau kurang sensitif |
| Alarm api terlalu sensitif | Turunkan `FLAME_THRESHOLD` (1500). Naikkan kalau kurang sensitif |

## 5. Setelah tes (Claude)

- [ ] Sesuaikan `GAS_MARGIN` dan `FLAME_THRESHOLD` dari angka asli.
- [ ] Isi tabel hasil pengujian dan pin dari data asli, bukan simulasi.
- [ ] Revisi `Deteksi_Gas_dan_Api_IoT_Kelompok10.pptx`: slide 1-4, 6, 7, dan 11 masih menyebut Telegram. Slide 10 masih menulis dasbor web dan buka tutup jalur gas sebagai rencana.

## Setup server dari nol

Sudah selesai, jadi tidak perlu diulang. Kalau suatu saat harus membuat ulang Neon dan Render, ikuti `Tubes/dashboard-web/README.md`. Di Render, plan bawaannya $7 per bulan, jadi ganti ke Free. Isi env lewat **Add from .env** dengan `DATABASE_URL` dan `KUNCI_ALAT` dari `.env.local`.

## Belum beres

- [x] Service Render lama `deteksi-gas-api` sudah dihapus 13 Desember 2026, diganti `lpg-guard` dengan database yang sama. Alat yang masih memakai alamat lama harus di-upload ulang.
- [x] Kunci asli diterima server online 13 Desember 2026.
- [ ] Login asli belum dites di versi gabungan.
- [ ] Perubahan setup Neon di `dashboard-web/` belum di-commit: `.gitignore`, `package.json`, `package-lock.json`, `neon.ts`. Server online tidak membutuhkannya. Tunggu keputusan Faiz sebelum commit dan push.
- [ ] Pemilik bot mencabut token Telegram lama lewat `/revoke` di @BotFather.

## Sudah terbukti jalan

- Server online: halaman terbuka, database terbaca, kunci salah ditolak. Login berhasil di service lama.
- Simpan data dan riwayat setelah restart, di branch Neon sementara.
- Dengan data simulasi di laptop: kondisi aman, gas, api, offline, tombol valve, dan reset ditolak saat bahaya.
- `.ino` lolos compile dengan core ESP32 4.0.0, sebelum `SERVER_URL` dan `KUNCI_ALAT` diisi.

Belum pernah dites: kunci asli dari ESP32 ke server online, dan semua perangkat keras.

## Aturan untuk Claude

- Jangan menampilkan isi `.env.local` atau kunci di `.ino`. Faiz sendiri yang memasukkan password dan kunci ke situs.
- `npm start` dan `npm run simulasi` di laptop memakai SQLite lokal dan tidak menyentuh Neon. Jangan arahkan `URL_SERVER` ke server online.
- Kode tugas tidak boleh berisi komentar (aturan `Kulyeah/CLAUDE.md`).
- Tanya gaya dulu sebelum mengubah desain. Yang dipilih: rumah pintar, tema ikut perangkat, HP dan laptop setara, animasi terasa hidup.
- Cek aturan AI dosen sebelum tugas dikumpulkan.
