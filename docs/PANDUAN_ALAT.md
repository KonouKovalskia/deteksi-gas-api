# Panduan Alat LPG Guard

Panduan praktis merakit, meng-upload firmware, mengatur Wi-Fi dari HP, dan mengatasi masalah.

## 1. Kebutuhan

- ESP32 DOIT DEVKIT V1 (30 pin) + kabel USB data (hanya untuk upload pertama)
- Sensor gas MQ-2 + resistor 10 kΩ dan 20 kΩ (pembagi tegangan)
- Sensor api KY-026 (opsional; saat ini dicopot → `PAKAI_SENSOR_API = false`)
- Buzzer pasif 3,3 V
- Modul relay 1 channel 5 V
- Adaptor daya ESP32 (5 V) untuk pemakaian tanpa laptop
- Nanti: solenoid valve + catu daya sesuai tegangan valve (bisa lewat step-down)

## 2. Wiring

| Komponen | Kaki | Sambung ke | Catatan |
| --- | --- | --- | --- |
| MQ-2 | VCC | VIN (5 V) | |
| MQ-2 | GND | GND | Semua GND disatukan |
| MQ-2 | AO | pembagi 10k (seri) + 20k (ke GND) → **GPIO 34** | Jangan langsung ke ESP32 (AO bisa 5 V) |
| KY-026 | VCC (+) | 3V3 | |
| KY-026 | GND | GND | |
| KY-026 | AO | **GPIO 32** | Jangan pakai DO |
| Buzzer pasif | VCC / GND | 3V3 / GND | Polaritas sesuai modul |
| Buzzer pasif | I/O | **GPIO 25** | Buzzer aktif: ubah `BUZZER_PASSIVE = false` |
| Relay | VCC / GND | VIN (5 V) / GND | |
| Relay | IN | **GPIO 27** | Relay nyala = katup terbuka |
| LED bawaan | — | **GPIO 2** | Tanpa kabel |

Solenoid valve nanti: catu daya valve terpisah (sesuai tegangan valve; step-down bila perlu), kontak relay di **COM–NO**, dan GND catu daya disatukan dengan GND ESP32 (modul relay optocoupler biasanya sudah terisolasi; periksa modulnya). Jauhkan relay dari gas karena percikan kontak bisa membakar gas. Jangan memakai listrik PLN pada prototipe meja.

## 3. Upload firmware (Arduino IDE)

1. Pasang Arduino IDE 2.
2. Preferences → Additional boards manager URLs: `https://espressif.github.io/arduino-esp32/package_esp32_index.json`.
3. Boards Manager → cari `esp32` → pasang **esp32 by Espressif Systems 4.0.0**.
4. Buka folder `firmware/deteksi_gas_web/` (berisi `deteksi_gas_web.ino` dan `setup_page.h`).
5. Pilih board **DOIT ESP32 DEVKIT V1** dan port COM yang muncul.
6. Klik **Upload**. Jika berhenti di `Connecting...`, tahan tombol **BOOT** di board sampai proses tulis mulai.
7. Setelah selesai, board restart otomatis.

Tidak perlu mengisi `WIFI_SSID` atau `KUNCI_ALAT` di kode: keduanya diatur dari HP lewat mode setup Wi-Fi. Nilai di kode hanya cadangan.

## 4. Mengatur Wi-Fi & KUNCI_ALAT dari HP (tanpa laptop)

Mode setup terbuka otomatis bila Wi-Fi belum diatur, Wi-Fi gagal tersambung, atau kunci ditolak server. Bisa juga dipicu dari **Perangkat → Ganti Wi-Fi ESP32** atau Serial `w`.

1. Colok ESP32 ke adaptor. Tunggu 5–25 detik.
2. Di HP, buka daftar Wi-Fi dan sambungkan ke **`LPG-Guard-Setup`** (tanpa sandi).
3. Buka `http://192.168.4.1` di browser. (Di beberapa HP halaman ini muncul otomatis; jika muncul peringatan "tanpa internet", pilih tetap tersambung.)
4. Tekan **Pindai Wi-Fi sekitar**, pilih Wi-Fi rumah (2,4 GHz), isi sandi.
5. Isi **Alamat server** `https://lpg-guard.onrender.com` (default).
6. Tempel **KUNCI_ALAT** dari Render → Environment. Kunci minimal 16 karakter dan harus sama dengan di server.
7. Tekan **Simpan & sambungkan**. ESP32 restart otomatis, lalu online di dashboard.

Catatan:

- Jika sudah pernah menyimpan kunci, kolom kunci boleh dikosongkan saat hanya mengganti Wi-Fi.
- Hotspot setup aktif maksimal 5 menit bila dipicu dari dashboard; jika habis, ESP32 restart dan mencoba Wi-Fi tersimpan lagi. Picu ulang dengan melepas-pasang daya (jika Wi-Fi tersimpan salah, hotspot akan terbuka lagi setelah ±25 detik).
- Mode setup tidak bisa dibuka saat bahaya aktif (gas/api terdeteksi) agar alarm lokal tetap berjalan.
- Jika kunci salah, setelah 3 kali ditolak server ESP32 otomatis membuka hotspot setup lagi.
- LED bawaan berkedip pelan saat mode setup; Serial Monitor 115200 menampilkan instruksi.

## 5. Perilaku buzzer, alarm, dan katup

- Buzzer bahaya: gas = *tititititi* cepat (80 ms nyala/jeda, 2200 Hz); api = *tiiitt tiiitt* panjang (650 ms nyala, 350 ms jeda, 3200 Hz). Tes buzzer dari dashboard: pola gas 1,5 detik.
- Saat menyala: pemanasan sensor gas 60 detik (baseline diambil dari NVS bila ada, atau dihitung & disimpan saat udara bersih).
- Bahaya → status merah, buzzer berbunyi, katup menutup, kirim data langsung.
- **Matikan Buzzer** → suara berhenti, status tetap merah. Tidak mengunci; begitu gas/api hilang (setelah jeda aman 3 detik gas / 1 detik api), alarm pulih otomatis dan kejadian baru akan berbunyi lagi.
- Katup manual: tombol Tutup/Buka katup. Buka katup ditolak saat bahaya aktif. Katup terbuka otomatis setelah aman kecuali sebelumnya ditutup manual.
- Kalibrasi ulang baseline: tombol **Kalibrasi ulang gas** di Perangkat atau serial `b`, dilakukan di udara bersih saat aman.

## 6. Serial Monitor (115200 baud)

| Tombol | Fungsi |
| --- | --- |
| `m` | Matikan / nyalakan buzzer saat bahaya |
| `b` | Kalibrasi ulang baseline gas |
| `t` | Tes buzzer 1,5 detik |
| `w` | Buka mode atur Wi-Fi |
| `h` | Bantuan |

Log juga menampilkan `Gas`, `naik`, `Api`, status WiFi, status buzzer/katup, serta kode kegagalan kirim (`401` kunci salah, `404` alamat server salah, minus = server tidak terjangkau).

## 7. Troubleshooting

| Gejala | Penyebab & solusi |
| --- | --- |
| Buzzer bunyi terus padahal tidak ada gas | Pastikan firmware v2.2 ter-upload. Jika sensor api dicopot, `PAKAI_SENSOR_API` harus `false`. |
| Buzzer tidak bunyi saat tes | Cek `BUZZER_PASSIVE`, `BUZZER_ACTIVE_LOW`, kabel GPIO 25, dan polaritas buzzer. |
| Relay terbalik | Ubah `RELAY_ACTIVE_LOW`. |
| Gas terlalu sensitif / kurang sensitif | Ubah `GAS_MARGIN` (naikkan = kurang sensitif), lalu upload & kalibrasi ulang baseline di udara bersih. |
| `401` di Serial Monitor | `KUNCI_ALAT` tidak sama dengan Render. ESP32 akan membuka hotspot setup setelah 3 kali gagal; masukkan kunci yang benar. |
| `404` | Alamat server salah; atur ulang lewat mode setup Wi-Fi. |
| Kode minus / timeout | Server belum bangun (Render free tidur ±1 menit), internet putus, atau alamat lokal salah. Alarm lokal tetap jalan. |
| Hotspot `LPG-Guard-Setup` tidak muncul | Tunggu sampai 25 detik setelah daya masuk (ESP32 mencoba Wi-Fi tersimpan dulu). Jika tetap tidak muncul dan perangkat tidak online, tekan tombol EN/RST atau lepas-pasang daya. Pastikan HP bisa melihat jaringan 2,4 GHz. |
| WiFi tidak mau tersambung | Gunakan 2,4 GHz tanpa halaman login (hotspot HP 2,4 GHz aman). Salah sandi → ESP32 membuka hotspot setup lagi setelah ±25 detik. |
| Angka gas 0/4095 terus | Cek kabel AO, pembagi tegangan, dan pemanasan 60 detik. Pastikan baseline dikalibrasi di udara bersih. |
| Api selalu terdeteksi | Jauhkan dari sinar matahari/lampu terang, atau set `PAKAI_SENSOR_API = false` selama sensor dicopot. |
| Dashboard "Perangkat terputus" | Cek daya ESP32, apakah hotspot/ WiFi rumah aktif, dan apakah Serial Monitor menunjukkan `WiFi terhubung` serta tidak ada `Gagal kirim ke server`. |
| Tombol Ganti Wi-Fi tidak bisa ditekan | Hanya operator, perangkat harus online, dan tidak sedang bahaya/menunggu perintah. |
