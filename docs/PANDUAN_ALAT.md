# Panduan Alat LPG Guard

Panduan praktis merakit, meng-upload firmware, mengatur Wi-Fi dari HP, dan mengatasi masalah.

> **Pembaruan firmware v2.4 (wajib baca [MULAI.md](../MULAI.md)):**
> - Alarm gas/api kini **terkunci**: buzzer tetap berbunyi sampai **Matikan Buzzer**/serial `m`, walaupun sensor sudah pulih. Bit alarm belum diakui disimpan di NVS.
> - Relay/katup **tertutup saat boot dan setelah alarm**; operator harus membuka manual setelah verifikasi. Mute tidak membuka katup. Posisi relay bukan umpan balik mekanis katup.
> - Pengaturan sensor (mode relatif/absolut, margin gas default **+150**, hysteresis, waktu pemulihan, ambang api, pola bunyi) dapat diubah dari **Perangkat → Pengaturan perangkat** di HP dan dikonfirmasi ESP32; disimpan di NVS `lpg/cfg1`.
> - Hotspot `LPG-Guard-Setup` kini **memakai sandi**: kirim `?` di Serial Monitor 115200 untuk melihat `SETUP-PASS ...`; pintu masuk `http://lpg.guard` atau `http://192.168.4.1`.
> - Insiden offline (hingga 8) diantrekan di NVS lalu disinkronkan otomatis; riwayat server hingga 500 insiden (ekspor CSV memuat semuanya).
> - Pembaruan firmware bertanda tangan dapat diunggah lewat **Perangkat → Pembaruan firmware** (paket `.lpg` build lebih baru). Core Arduino yang dipakai v2.4: **esp32 3.3.7**.

## 1. Kebutuhan

- ESP32 DOIT DEVKIT V1 (30 pin) + kabel USB data (hanya untuk upload pertama)
- Sensor gas MQ-2 + resistor 10 kΩ dan 20 kΩ (pembagi tegangan)
- Sensor api KY-026 (plug-and-play; tinggal pasang ke GPIO32, tidak perlu upload ulang)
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
| KY-026 | AO | **GPIO 32** | Jangan pakai DO. Bisa dipasang/dicopot saat firmware v2.3+ tanpa upload ulang |
| Buzzer pasif | VCC / GND | 3V3 / GND | Polaritas sesuai modul |
| Buzzer pasif | I/O | **GPIO 25** | Buzzer aktif: ubah `BUZZER_PASSIVE = false` |
| Relay | VCC / GND | VIN (5 V) / GND | |
| Relay | IN | **GPIO 27** | Relay nyala = katup terbuka; katup tertutup = relay OFF (normal, fail-safe) |
| LED bawaan | — | **GPIO 2** | Tanpa kabel |

Solenoid valve nanti: catu daya valve terpisah (sesuai tegangan valve; step-down bila perlu), kontak relay di **COM–NO**, dan GND catu daya disatukan dengan GND ESP32 (modul relay optocoupler biasanya sudah terisolasi; periksa modulnya). Jauhkan relay dari gas karena percikan kontak bisa membakar gas. Jangan memakai listrik PLN pada prototipe meja.

**Kenapa relay terlihat "diam"/LED mati saat katup ditutup?** Itu disengaja dan fail-safe. Dengan `RELAY_ACTIVE_LOW = true`, GPIO27 `LOW` menyalakan relay = katup terbuka. Saat menutup katup (manual atau otomatis karena bahaya), relay dimatikan (`HIGH`) sehingga LED relay mati dan koil tidak berbunyi—untuk solenoid valve NC (normally closed), tanpa daya justru katup tertutup. Dashboard menampilkan status **Relay ON/OFF** di halaman Perangkat dan info relay di kartu katup. Jika modul relay Anda aktif-tinggi, ubah `RELAY_ACTIVE_LOW = false` di firmware.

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

Firmware v2.3 menyimpan **dua profil Wi-Fi** di NVS: utama (`jaringan`) dan cadangan (`jaringan2`). Saat boot ESP32 mencoba Wi-Fi utama ±14 detik, lalu cadangan ±14 detik; bila gagal semua, hotspot setup terbuka. Menyimpan Wi-Fi baru lewat halaman setup otomatis menjadikan Wi-Fi utama lama sebagai cadangan.

Mode setup juga terbuka otomatis bila Wi-Fi belum diatur, kunci ditolak server 3×, Wi-Fi putus >60 detik, atau dipicu dari **Perangkat → Ganti Wi-Fi ESP32** / Serial `w`.

1. Colok ESP32 ke adaptor. Tunggu 5–30 detik (bila dua profil tersimpan dicoba bergantian).
2. Dapatkan **sandi hotspot setup** dengan menghubungkan USB ke laptop (sekali saja), buka Serial Monitor 115200 dan kirim karakter `?`; catat `SETUP-PASS ...`. Sandi tersimpan di NVS `lpg/apPass`.
3. Di HP, sambungkan ke **`LPG-Guard-Setup`** memakai sandi tersebut. Pilih tetap tersambung bila muncul peringatan "tanpa internet".
4. Halaman setup biasanya **terbuka otomatis** di browser HP. Jika tidak, matikan data seluler sementara lalu buka `http://lpg.guard` (cadangan `http://192.168.4.1`).
4. Tekan **Pindai Wi-Fi sekitar**, pilih Wi-Fi rumah / **hotspot HP 2,4 GHz**, isi sandi. Untuk hotspot HP, aktifkan hotspot 2,4 GHz (bukan 5 GHz saja); bila HP memakai WPA3-only, atur ke WPA2/WPA3 kompatibel.
5. Isi **Alamat server** `https://lpg-guard.onrender.com` (default).
6. Tempel **KUNCI_ALAT** dari Render → Environment. Kunci minimal 16 karakter dan harus sama dengan di server.
7. Tekan **Simpan & sambungkan**. ESP32 restart otomatis, lalu online di dashboard.

Catatan:

- Jika sudah pernah menyimpan kunci, kolom kunci boleh dikosongkan saat hanya mengganti Wi-Fi.
- Hotspot setup aktif maksimal 5 menit bila dipicu dari dashboard; jika habis, ESP32 restart dan mencoba Wi-Fi tersimpan lagi. Bila kedua Wi-Fi salah, hotspot akan terbuka lagi setelah ±28 detik.
- Mode setup tidak bisa dibuka saat bahaya aktif (gas/api terdeteksi) agar alarm lokal tetap berjalan.
- Jika kunci salah, setelah 3 kali ditolak server ESP32 otomatis membuka hotspot setup lagi.
- LED bawaan berkedip pelan saat mode setup; Serial Monitor 115200 menampilkan instruksi.

## 5. Perilaku buzzer, alarm, dan katup

- Buzzer bahaya (v2.4, dapat diubah dari Pengaturan perangkat): gas = *tititititi* cepat (default 80 ms nyala/jeda, 2200 Hz); api = *tiiitt tiiitt* panjang (default 650 ms nyala, 350 ms jeda, 3200 Hz). Tes buzzer dari dashboard: pola gas 1,5 detik.
- Saat menyala: pemanasan sensor gas 60 detik (baseline diambil dari NVS; bila belum ada dipakai referensi sementara 140 dan tidak disimpan). Sensor api tetap aktif selama pemanasan.
- Sensor api plug-and-play: KY-026 cukup dipasang ke GPIO32 (AO). `bacaApi()` mengecek pin dengan pull-up internal; saat sensor dicopot pin melayang dibaca aman **4095** (tidak alarm palsu), saat sensor terpasang pembacaan ADC asli dipakai dan alarm api aktif di bawah 1500 ADC (default). Tidak perlu mengubah `PAKAI_SENSOR_API` atau upload ulang.
- Bahaya → status merah, buzzer berbunyi, katup menutup, kirim data langsung.
- **Alarm terkunci (v2.4):** **Matikan Buzzer** menghentikan suara dan mengakui insiden; status sensor tetap BAHAYA sampai gas/api pulih. Jika sensor pulih lebih dulu, status menjadi **ALARM TERSIMPAN** dan buzzer tetap berbunyi sampai diakui manual. Sumber bahaya baru memicu buzzer lagi. Insiden selesai saat sensor pulih walaupun buzzer belum diakui.
- Katup manual: tombol Tutup/Buka katup. Buka katup ditolak saat bahaya/alarm belum diakui atau sinyal belum stabil; pada v2.4 katup **tidak** terbuka otomatis setelah aman—operator harus membuka manual.
- Relay fail-safe: relay ON = katup terbuka; relay OFF = katup tertutup (LED relay mati dan koil senyap adalah normal). Saat boot relay tertutup. Telemetri mengirim `relayNyala` dan dashboard menampilkan Relay ON/OFF di halaman Perangkat.
- Kalibrasi ulang baseline: tombol **Kalibrasi ulang gas** di Perangkat atau serial `b`, hanya saat udara bersih, alarm tidak aktif, katup tertutup manual, dan sinyal stabil 30 detik. Baseline manual (30–3944 ADC) harus dalam ±15 ADC dari rerata.
- Pengaturan dari HP: **Perangkat → Pengaturan perangkat** menampilkan nilai aktual ESP32, pratinjau ambang efektif, validasi, Terapkan/Muat dari alat, dan konfirmasi ACK dari perangkat. Perubahan disimpan di NVS dan tetap ada setelah restart. Perubahan diblokir saat alarm/pemanasan/tidak stabil.

## 5b. Notifikasi HP

Buka dashboard Render di HP → halaman **Info** → kartu **Notifikasi HP** → **Aktifkan di HP ini** → **Kirim notif uji**. Android cukup lewat Chrome; iPhone/iPad (iOS 16.4+) harus lewat Safari → **Bagikan → Tambah ke Layar Utama**, lalu dibuka dari ikon LPG Guard. Notifikasi yang dikirim: bahaya gas/api, kondisi aman kembali, buzzer dimatikan/dinyalakan, katup manual, kalibrasi, perintah gagal, perangkat terputus/menyala ulang, dan pesan uji.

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
| Buzzer bunyi terus padahal tidak ada gas | Pastikan firmware v2.3+ ter-upload. Firmware ini otomatis membaca sensor api yang dicopot sebagai 4095 (aman); cek log Serial/telemetri `api`—jika tetap rendah padahal tidak ada api, periksa kabel AO KY-026 atau kabel gas MQ-2. |
| Buzzer tidak bunyi saat tes | Cek `BUZZER_PASSIVE`, `BUZZER_ACTIVE_LOW`, kabel GPIO 25, dan polaritas buzzer. |
| Relay terbalik | Ubah `RELAY_ACTIVE_LOW`. |
| Relay diam/LED mati saat katup ditutup | Normal & fail-safe: katup tertutup = relay OFF (solenoid NC tertutup tanpa daya). Dashboard menampilkan Relay OFF. |
| Gas terlalu sensitif / kurang sensitif | Ubah `GAS_MARGIN` (naikkan = kurang sensitif), lalu upload & kalibrasi ulang baseline di udara bersih. |
| `401` di Serial Monitor | `KUNCI_ALAT` tidak sama dengan Render. ESP32 akan membuka hotspot setup setelah 3 kali gagal; masukkan kunci yang benar. |
| `404` | Alamat server salah; atur ulang lewat mode setup Wi-Fi. |
| Kode minus / timeout | Server belum bangun (Render free tidur ±1 menit), internet putus, atau alamat lokal salah. Alarm lokal tetap jalan. |
| Hotspot `LPG-Guard-Setup` tidak muncul | Tunggu sampai ±30 detik setelah daya masuk (ESP32 mencoba Wi-Fi utama lalu cadangan). Jika tetap tidak muncul dan perangkat tidak online, tekan tombol EN/RST atau lepas-pasang daya. Pastikan HP bisa melihat jaringan 2,4 GHz. |
| WiFi tidak mau tersambung | Gunakan 2,4 GHz (bukan 5 GHz saja), tanpa halaman login (hotspot HP 2,4 GHz aman; atur kompatibilitas WPA2/WPA3 bila perlu). Salah sandi → ESP32 mencoba cadangan lalu membuka hotspot setup lagi setelah ±28 detik. |
| Halaman setup tidak terbuka otomatis | Matikan data seluler sementara, lalu buka `http://lpg.guard` atau `http://192.168.4.1` di browser HP. |
| Angka gas 0/4095 terus | Cek kabel AO, pembagi tegangan, dan pemanasan 60 detik. Pastikan baseline dikalibrasi di udara bersih. |
| Api selalu terdeteksi padahal tidak ada api | Pastikan firmware v2.3+ (sensor dicopot otomatis 4095). Jika sensor terpasang dan tetap terdeteksi, jauhkan dari sinar matahari/lampu IR terang atau periksa kabel AO/DO—jangan pakai pin DO. |
| Notifikasi HP tidak masuk | Pastikan dashboard dibuka lewat HTTPS (`https://lpg-guard.onrender.com`), izin notifikasi diizinkan, dan di iPhone sudah dipasang ke Layar Utama lalu dibuka dari ikonnya. Coba **Kirim notif uji**; setelah server restart/redeploy, buka ulang dashboard agar langganan tersinkron otomatis, atau matikan lalu aktifkan ulang notifikasi. |
| Dashboard "Perangkat terputus" | Cek daya ESP32, apakah hotspot/Wi-Fi rumah aktif, dan apakah Serial Monitor menunjukkan `WiFi terhubung` serta tidak ada `Gagal kirim ke server`. |
| Tombol Ganti Wi-Fi tidak bisa ditekan | Hanya operator, perangkat harus online, dan tidak sedang bahaya/menunggu perintah. |
