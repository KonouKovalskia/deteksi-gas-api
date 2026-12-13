# LPG Guard

Dashboard Pemrograman Platform IoT untuk satu ESP32. Jalur yang dapat langsung didemokan menggunakan sensor dan aktuator simulasi. Semua hasil uji fisik masih terbuka. Prototipe ini hanya untuk pengujian meja tanpa gas.

## Jalur yang dipakai: ESP32 HTTPS, Render, dan Neon

ESP32 dengan `deteksi_gas_web.ino` mengirim data ke `POST /api/alat` memakai header `X-Kunci-Alat`. Server menerjemahkannya ke format LPG Guard, jadi broker MQTT tidak diperlukan. Dashboard bisa menutup katup, mereset alarm, dan membuka katup lagi. Server menolak reset selama gas atau api masih terdeteksi.

Di **Perangkat → USB dan Wi-Fi**, operator bisa memakai kabel USB lewat Chrome atau Edge di laptop:

- **Data lewat USB:** browser meneruskan data ESP32 ke server dan perintah katup kembali ke alat. Tab harus tetap terbuka dan laptop tetap butuh internet. Kalau ESP32 sedang berhasil mengirim lewat Wi-Fi, data USB tidak dipakai.
- **Atur Wi-Fi:** nama dan sandi disimpan di ESP32 tanpa melewati server, dan menggantikan isi `WIFI_SSID` di `.ino`.

Render cukup memakai paket gratis dengan dua variabel:

| Variabel | Isi |
|---|---|
| `DATABASE_URL` | Alamat Neon |
| `KUNCI_ALAT` | Minimal 16 karakter, sama dengan di `.ino` |

Build command `npm install`, start command `npm start`, health check `/healthz`. `ORIGIN` mengikuti `RENDER_EXTERNAL_URL`. Untuk sementara akunnya `operator` / `operator-demo` dan `pemantau` / `pemantau-demo`. Sandi ini mudah ditebak, jadi ganti lewat `LIVE_OPERATOR_PASSWORD` dan `LIVE_VIEWER_PASSWORD` (minimal 12 karakter) sebelum dipakai di luar tes.

Server bekerja dengan SQLite dan menyimpan salinannya ke tabel `cadangan_guard` di Neon: beberapa detik setelah ada kejadian, tiap 5 menit saat ada data baru, dan saat server berhenti. Salinan memuat insiden, kejadian, perintah, langganan notifikasi, dan sampel 15 menit terakhir. Kalau server mati mendadak, kejadian beberapa detik terakhir bisa hilang. Jalankan hanya satu instans.

Coba di laptop dengan `.env.local` berisi `KUNCI_ALAT`:

    npm install
    npm start
    npm run simulasi

Di laptop server tidak membaca atau menulis Neon, jadi simulasi tidak mengotori data asli.

Bagian di bawah menjelaskan demo simulasi dan jalur MQTT opsional dengan `firmware/lpg_guard`.

## Demo lokal di Windows

1. Pastikan Node.js tersedia. Pengujian memakai Node.js 22.20.0 dengan modul bawaan `node:sqlite`. Ekstrak seluruh ZIP bila memakai paket unduhan.
2. Klik dua kali **Demo-LPG-Guard.cmd** dari folder proyek. Alternatif PowerShell di bawah menjalankan proses yang sama.
3. Setelah pesan server muncul, buka [http://127.0.0.1:8787](http://127.0.0.1:8787). Pertahankan jendela terminal selama demo. Gunakan alamat ini persis karena Host dan Origin diperiksa. Hentikan dengan Ctrl+C.

```powershell
node .\backend\src\server.js --demo
```

| Akses simulasi lokal | Nama pengguna | Kata sandi contoh |
|---|---|---|
| Operator | `operator` | `operator-demo` |
| Pemantau | `pemantau` | `pemantau-demo` |

`--demo` hanya mendengarkan loopback dan mengabaikan konfigurasi eksternal. Jangan menyalin kredensial demo ke mode live. Di komputer dengan dependensi terpasang, demo memakai Fastify. ZIP rilis juga menyertakan hasil Flutter Web. Setelah diekstrak, demo dapat berjalan dengan Node.js saja lewat adaptor HTTP bawaan. Semua jalur memakai kontrak API, SQLite dan simulator yang sama. Bila folder build belum ada, demo beralih ke pratinjau HTML di `backend/test/preview`. Jalur `npm start` memerlukan Fastify dan build Flutter Web.

**Sumber data selalu Simulasi dalam demo.** Database baru memuat lima menit pertama berupa sampel sintetis deterministik. Simulasi baru siap untuk uji, sedangkan sesudah proses dimulai ulang pilih **Izinkan uji lokal** di Perangkat. Database simulasi dan live masing-masing ada di `backend/state/sim.sqlite` dan `backend/state/live.sqlite`. Sampel disimpan tujuh hari, riwayat dan audit 30 hari, serta insiden aktif dipertahankan. Proses pembersihan berjalan ketika server dimulai dan setiap jam.

## Alur ESP32 dengan adaptor

Satu kali persiapan memakai kabel USB data. Saat presentasi ESP32 memakai adaptor yang sesuai spesifikasi board dan daya rangkaian yang sudah diperiksa. Koneksi ke dashboard melalui internet memerlukan Wi-Fi, waktu SNTP yang benar, broker MQTT TLS dan backend aktif. Broker dan backend harus berada pada mesin yang tetap menyala ketika laptop dimatikan. Konfigurasi loopback Mosquitto di laptop hanya untuk uji lokal.

1. Verifikasi board dan rangkaian sesuai bagian firmware. Siapkan firmware dengan identitas perangkat, alamat broker, akun MQTT khusus alat, CA dan SNTP pada salinan lokal `private.h`. Biarkan SSID dan sandi Wi-Fi kosong bila memakai pengaturan web. Proses Verify tidak mengubah board. Pemasangan firmware memerlukan persetujuan dan pemeriksaan perangkat.
2. Masuk sebagai operator di dashboard **mode ESP32** pada Chrome atau Edge desktop melalui HTTPS. Buka **Perangkat → Wi-Fi ESP32**. Tutup Serial Monitor karena port hanya bisa dibuka satu aplikasi. Membuka port USB dapat memicu reboot. Jangan membuka port saat terjadi insiden.
3. Siapkan Wi-Fi atau hotspot 2,4 GHz berpassword tanpa halaman masuk. Masukkan SSID dan sandi, konfirmasi kondisi meja, lalu pilih port yang cocok. Pilih hanya board milik Anda. Pemeriksaan identitas serial mencegah salah pilih biasa, namun tidak mengautentikasi perangkat palsu secara kriptografis.
4. Sandi hanya lewat kabel serial dan tidak disimpan oleh dashboard. Firmware menyimpan satu profil di NVS setelah memperoleh alamat IP. Jika koneksi gagal, firmware mencoba kembali jaringan lama. NVS pada profil contoh tidak dienkripsi. Jaga akses fisik ke alat. Jika respons terlambat, periksa keadaan board sebelum mengulangi.
5. Tunggu label **ESP32**, status **Terhubung**, umur data yang terus diperbarui dan jam sinkron. Periksa kedua kanal. Wi-Fi tersambung saja belum membuktikan MQTT berhasil. Setelah berpindah daya, pastikan uptime dimulai lagi dan ada sampel baru. Ulangi pengaturan USB jika jaringan presentasi berubah. HP hanya perlu internet untuk membuka dashboard.

## Render untuk simulasi atau MQTT

Bagian ini untuk mode simulasi atau MQTT. Untuk ESP32 lewat HTTPS, ikuti bagian di atas.

- Dari root repo jalankan `npm ci` lalu `npm start` pada Node.js 22.20.0 atau versi kompatibel. Instalasi root memasang dependensi terkunci dari `backend`. Rilis ini membawa hasil Flutter Web. Bila mengubah kode Flutter, bangun ulang dan sertakan perubahan `dashboard/build/web` pada rilis. Health check Render memakai `/healthz` dan hanya menunjukkan proses HTTP hidup.
- Di Render atur `MODE=sim` untuk pratinjau, `ORIGIN` ke URL HTTPS layanan persis tanpa garis miring akhir, `SIM_OPERATOR_PASSWORD` dan `SIM_VIEWER_PASSWORD` minimal 12 karakter dan berbeda. Variabel `RENDER=true` dan `PORT` disediakan platform. Jangan gunakan akun demo di internet. HTTPS dihentikan di proksi Render. Server memeriksa Host dan protokol, lalu memasang cookie Secure.
- Untuk `MODE=live`, pasang penyimpanan persisten, tetapkan `DATA_DIR` ke direktori mount yang sudah ada, misalnya `/var/data`. Jalankan satu instans dengan disk SQLite. Layanan yang berhenti saat idle tidak cocok untuk pemantauan terus-menerus. Basis data Neon milik versi lama tidak dimigrasi. Alihkan trafik hanya setelah menguji perangkat dan pemulihan data.
- Masukkan konfigurasi `LIVE_` seperti di `backend/.env.example` melalui pengaturan privat. Gunakan alamat broker yang dapat dicapai server dan ESP32, dengan verifikasi sertifikat. Simpan CA sebagai secret file dan atur `LIVE_MQTT_CA` ke path berkas di server. Jangan menyalin `backend/.env` atau `private.h` ke Git. Kredensial contoh saja yang masuk distribusi.

## Alur presentasi

1. Masuk sebagai operator. Di Monitor tunjukkan label sumber, umur sampel, gas dalam ADC mentah, api, buzzer, relay, dan keterangan posisi katup. Pilih grafik Gas atau Api dan rentang 1, 5, 15 menit. Tampilkan ambang serta tabel delapan sampel terakhir. Perubahan gas dibandingkan dengan nilai acuan. Angka ADC belum menunjukkan ppm atau ukuran api. Ketuk, geser, atau gunakan panah kiri dan kanan pada grafik.
2. Buka Perangkat → Skenario uji. Coba Pemanasan, Api saat pemanasan, lalu Keduanya. Satu insiden memuat dua penyebab. Pilih Lihat kejadian dan Tandai sudah dilihat. ACK hanya masuk log. Buzzer mengikuti alarm.
3. Pilih Putus ketika alarm aktif. Buka Riwayat lalu kembali ke Perangkat. Pilih Sambungkan. Untuk mengamati batas waktu, pilih Hentikan sampel. Data menjadi kedaluwarsa pada 6 detik dan perangkat offline pada 15 detik. Pilih Normal untuk melanjutkan sampel.
4. Untuk memulihkan simulasi pilih **Normal → Pemeriksaan lokal → Izinkan uji lokal**. Langkah ini meniru dua tindakan di alat. Panel ini tidak tersedia di mode live.
5. Coba uji buzzer, tunggu selesai, lalu uji relay. Hentikan keluaran uji mencabut izin uji. Izinkan lagi dari panel simulator jika akan mengulang. Uji hasil ditolak, tanpa respons, dan terlambat dengan memilih skenario tersebut sebelum mengirim perintah. Uji di akun pemantau untuk melihat pembatasan akses.
6. Buka pengaturan notifikasi. Mode lokal menjelaskan status izin dan alasan jika push tidak siap. Mode pratinjau tidak menghubungi layanan push atau Telegram.

## Jalur Flutter Web dan Fastify

Untuk membangun ulang, gunakan Flutter 3.50.3, Dart 3.14.3, Node.js 22.20.0, npm dan Chrome. Instalasi pertama memerlukan akses ke pub.dev, npm dan aset Flutter. Skrip PowerShell di bawah mencari Flutter di PATH atau di `C:\workspace\flutter` pada mesin pengembangan. Jalankan dari induk proyek. Lewati perintah penyalinan jika `backend/.env` sudah ada. Skrip berhenti jika satu tahap gagal dan tidak mengunggah firmware.

```powershell
.\infra\siapkan.ps1
Set-Location .\backend
Copy-Item -LiteralPath .env.example -Destination .env -ErrorAction Stop
npm.cmd start
```

Default `MODE=sim` dan origin loopback. Barlow Condensed, Inter, IBM Plex Mono dan lisensinya disertakan. Urutan manual berikut dapat dipakai untuk memeriksa setiap tahap.

```powershell
# Mulai dari folder induk
Set-Location .\backend
npm.cmd ci
npm.cmd test
Set-Location ..\dashboard
flutter pub get --enforce-lockfile
flutter analyze
flutter test
flutter build web --release --no-web-resources-cdn
Set-Location ..\backend
npm.cmd start
```

Gunakan `backend/package-lock.json` dan `dashboard/pubspec.lock` untuk mengulang instalasi. Bootstrap di `dashboard/web/flutter_bootstrap.js` memuat CanvasKit lokal. Hanya `sw.js` yang mengelola push. Jangan menyimpan data API, SSE atau cookie di cache.

## Integrasi jaringan uji

1. Pilih nama host LAN dengan sertifikat yang dipercaya HP dan komputer. Pastikan DNS, SNTP, akses jaringan uji dan aturan firewall sesuai. Jangan publikasikan broker. Tentukan IP antarmuka lab di `infra/mosquitto.conf`. Default loopback mencegah akses dari ESP32 sampai alamat diubah. Letakkan sertifikat server broker sebagai `infra/broker.crt` dan kunci privat sebagai `infra/broker.key`. Gunakan nama host yang cocok dengan SAN sertifikat.
2. Dari folder `infra` jalankan perintah berikut dengan Mosquitto terpasang. Gunakan sandi unik. Pembuatan pertama tidak boleh menimpa file akun yang ada.

```powershell
if (!(Test-Path -LiteralPath .\passwd)) { mosquitto_passwd -c .\passwd esp32-01 }
mosquitto_passwd .\passwd guard-api
mosquitto -c .\mosquitto.conf
```

3. Di `backend/.env` atur `MODE=live`, `ORIGIN=https://nama-host-lab:8443` tanpa garis miring akhir, `BIND` ke alamat antarmuka lokal, `HTTPS_KEY` dan `HTTPS_CERT` ke path sertifikat web. Atur `LOCATION` sesuai label meja. Isi `LIVE_OPERATOR_PASSWORD` serta `LIVE_VIEWER_PASSWORD` yang berbeda dan masing-masing minimal 14 karakter. Untuk simulasi HTTPS pakai variabel `SIM_` tersendiri dan pilih `MODE=sim`. Akun live menggunakan nama operator dan pemantau. Perubahan konfigurasi akun saat startup mencabut sesi lama.
4. Isi `LIVE_MQTT_URL=mqtts://nama-broker-lab:8883`, `LIVE_MQTT_CA` ke berkas CA, `LIVE_MQTT_USER=guard-api` dan sandi khusus backend. Kredensial alat tetap terpisah. Gunakan path absolut dengan garis miring maju untuk lokasi berkas Windows. Jalankan `npm.cmd start` dari backend setelah build Flutter. Uji halaman dan API pada origin yang sama.
5. Topik `lpg/v1/esp32-01/` mengikuti ACL `infra/acl`. Kehadiran online dan Last Will memakai QoS 1 retained. Telemetri QoS 0 tanpa retain sekitar setiap dua detik dan saat perubahan. Event, receipt, commands serta command-result memakai QoS 1 tanpa retain. Transport baru memakai sesi bersih. Perintah ditujukan ke boot dan link aktif, berlaku lima detik. Sesudah tujuh detik hasil menjadi belum terkonfirmasi. Respons terlambat tetap menyisakan audit timeout. Tidak ada retry perintah setelah putus.
6. API `/api/v1` menggunakan GET session untuk token CSRF awal, kemudian POST session dengan Origin dan X-CSRF-Token. Gunakan token baru sesudah login untuk mutasi. Satu SSE `devices/{id}/stream` mengirim snapshot saat koneksi awal dan koneksi ulang. Grafik mengembalikan nilai, status dan celah independen per kanal. ID simulasi `sim-01` terpisah dari ID alat.

## Firmware dan verifikasi meja

**Seluruh pemetaan berikut berasal dari sketch.** Board yang disebut adalah DOIT DevKit V1 30 pin. Model fisik, FQBN, level aktif, keadaan saat boot, tipe sensor, batas masukan dan catu belum diverifikasi. Angka pin hanya untuk pencocokan inventaris.

| Komponen | Dari sketch | Bukti fisik |
|---|---|---|
| Gas AO | GPIO34 | Belum diuji |
| Api AO | GPIO32 | Belum diuji |
| Buzzer | GPIO25, diasumsikan pasif di sketch | Belum diuji |
| Relay | GPIO27, aktif-rendah di sketch | Belum diuji |
| LED | GPIO2, tidak diaktifkan oleh firmware baru | Belum diuji |

Gunakan hanya meja tanpa gas, tanpa selang dan tanpa tabung LPG. Kontak relay harus tanpa beban atau memakai indikator tegangan rendah yang sudah diverifikasi oleh petugas kompeten. Pengujian sensor menggunakan masukan uji yang disetujui. Sistem ini tidak mengukur posisi katup. Jangan menghubungkannya ke instalasi LPG. Nilai ADC, status GPIO dan perubahan kontak adalah tiga bukti terpisah.

```powershell
# Dari folder induk, gunakan CLI dari PATH atau paket Arduino IDE
$Cli = 'C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe'
& $Cli version
& $Cli board list
& $Cli core list
& $Cli lib list
```

Pada 13 Desember 2026, **Verify Arduino IDE 2.3.11 berhasil** dengan esp32 by Espressif Systems 4.0.0, ArduinoJson 7.4.3 dan MQTT 2.6.0 oleh Joel Gaehwiler. Nama `guard_transport.h` menghindari konflik dengan `Network.h` milik ESP32 di Windows. Profil kompilasi DOIT ESP32 DEVKIT V1 berasal dari sketch dan entri boards.txt terpasang. FQBN untuk uji kompilasi adalah `esp32:esp32:esp32doit-devkit-v1`. Model fisik dan kecocokan profil masih perlu diperiksa.

IDE mencatat pemakaian program 1.124.198 dari 1.310.720 byte (85%) dan variabel global 69.084 dari 327.680 byte (21%). Hasil ini menggunakan konfigurasi contoh yang terkunci dan tanpa kredensial. Ukuran build yang dikonfigurasi untuk jaringan bisa berbeda.

Untuk mengulang, tambahkan indeks `https://espressif.github.io/arduino-esp32/package_esp32_index.json` di Preferences, pasang paket dan pustaka di atas, buka `firmware/lpg_guard/lpg_guard.ino`, pilih profil kompilasi lalu tekan Ctrl+R. Pemanggilan CLI terpisah dari terminal uji gagal memulai kompiler Xtensa dengan `Illegal System DLL Relocation`. Hasil kompilasi yang dilaporkan diperoleh dari Arduino IDE. COM6 terdeteksi sebagai USB serial, namun tipe board masih Unknown. Periksa ulang port aktual saat board tersedia.

- Salin `firmware/lpg_guard/config.example.h` ke `private.h` lokal. Tanpa berkas tersebut firmware menggunakan konfigurasi terkunci. Isi host, CA PEM, SNTP, akun broker alat dan jaringan secara privat. Tidak ada token Telegram di firmware.
- Verifikasi mapping, arah pembacaan, catu serta respons saat power-up dan reset terlebih dahulu. Tentukan baseline, delta, histeresis, jumlah sampel, durasi pemanasan per kanal dan waktu stabil dari hasil uji modul yang sebenarnya. Tingkatkan REVISION saat konfigurasi berubah. Nilai negatif atau nol pada parameter yang wajib positif merupakan penanda belum siap. Ujung rentang ADC diperlakukan sebagai pembacaan tak terverifikasi. Firmware tidak membuktikan kabel lepas.
- Flag verifikasi awal bernilai false. Aktifkan hanya flag yang sudah dibuktikan. GPIO yang belum terverifikasi tidak digerakkan. Pengendali eksternal dan kondisi pin sebelum setup tetap perlu diperiksa secara fisik. Batas durasi perangkat lunak untuk buzzer dan relay memakai margin penjadwalan, masing-masing 1.950 dan 950 ms. Ukur durasi fisik terhadap maksimum 2 s dan 1 s.
- Setelah profil diketahui, gunakan perintah berikut secara terpisah. Kompilasi tidak menyiratkan izin flash. Siapkan prosedur pemulihan dan salinan firmware lama yang sudah dibersihkan. Perintah unggah sengaja tidak dijalankan otomatis.

```powershell
$Fqbn = Read-Host 'FQBN yang sudah diverifikasi'
$Port = Read-Host 'Port aktual yang sudah diverifikasi'
& $Cli compile --fqbn $Fqbn .\firmware\lpg_guard
# Hanya sesudah izin flash, kondisi meja dan profil board terkonfirmasi
# & $Cli upload --port $Port --fqbn $Fqbn .\firmware\lpg_guard
# & $Cli monitor --port $Port --config baudrate=115200
```

Konsol lokal terawasi memakai baris `CHECKED_LOCAL` sesudah pemeriksaan fisik, kanal sehat dan pemicu stabil reda. Izin uji baru diberikan terpisah melalui `ARM_BENCH` saat sesi siap. Pastikan port serial hanya dapat diakses perawat alat. Tidak ada tindakan buka, reset, kalibrasi atau mute dari jaringan. STOP hanya menghentikan dan mengunci keluaran uji. Buzzer mengikuti penguncian alarm. Alarm dan maksimum delapan transisi penting disimpan di NVS. Jika antrean penuh, entri tertua digeser dan flag overflow dilaporkan. Bandingkan eventId dengan receipt backend. Uji Wi-Fi putus, listrik terputus, dan pergantian link dengan pencatatan lokal terpisah.

Sketch lama dibiarkan di lokasi pengguna dan dikecualikan dari paket. Jika token atau sandi sebelumnya pernah dibagikan dan masih aktif, cabut atau ganti melalui pengelola akun yang berwenang.

## Notifikasi

**Perangkat → Notifikasi** mengatur Web Push untuk browser ini. Pilihan suara tab memutar contoh dan membunyikan peringatan singkat saat insiden dimulai atau mendapat pemicu tambahan selama tab aktif. Suara tab tidak memengaruhi buzzer. Banner kritis tetap tampil meskipun izin browser belum diberikan. Di Android, buka URL HTTPS di Chrome lalu pilih Instal aplikasi atau Tambahkan ke layar utama. Izinkan notifikasi situs dan sistem.

Untuk email satu arah, gunakan alamat pengirim terverifikasi di `LIVE_EMAIL_FROM`, satu alamat penerima yang diizinkan di `LIVE_EMAIL_TO` dan kunci pengiriman Resend di `LIVE_RESEND_API_KEY`. Data ini hanya ada di pengaturan server. Untuk Telegram isi `LIVE_TELEGRAM_TOKEN` serta `LIVE_TELEGRAM_CHAT`. Mode simulasi hanya menggunakan variabel `SIM_`. Jangan berbagi tujuan dan kunci antarlingkungan. Operator dapat mengirim pesan uji ke tujuan tetap yang dikonfigurasi. Halaman hanya menampilkan status, tanpa alamat, token atau ID chat.

Pesan insiden memuat pemicu, lokasi, ID alat, waktu WIB, bacaan ADC yang valid dan tautan ke detail. Notifikasi awal serta eskalasi dikirim sekali per kanal melalui antrean. Status diterima gateway menandakan layanan menerima permintaan pengiriman. Verifikasi kotak masuk, spam dan tampilan HP secara terpisah. Jika server, broker atau jaringan terputus, notifikasi dapat terlambat atau tidak sampai.


Di origin HTTPS yang dipercaya, isi trio `VAPID_SUBJECT`, `VAPID_PUBLIC` dan `VAPID_PRIVATE` memakai prefiks lingkungan di contoh konfigurasi. Buat pasangan kunci privat dengan `npx --no-install web-push generate-vapid-keys` pada terminal privat setelah dependensi tersedia. Jangan bagikan output terminal. Pakai subjek kontak yang sah. Aplikasi memeriksa dukungan dan izin sebelum mengaktifkan langganan pribadi. Di iPhone, gunakan Safari → Bagikan → Tambahkan ke Layar Utama, buka dari ikon, lalu ketuk Aktifkan notifikasi.

Tombol tes mengirim [UJI] hanya ke langganan browser tersebut. Antrean persisten mencatat status, mengulang kegagalan sementara dalam 120 detik dan membersihkan endpoint 404 atau 410. Perbarui status setelah pengiriman. Diterima gateway belum membuktikan notifikasi terlihat. Catat OS, browser, izin, jaringan, waktu mulai dan waktu tampil untuk tab aktif, latar belakang serta layar terkunci. Tautan detail memerlukan akses ke jaringan dashboard. Untuk Telegram, isi pasangan TOKEN dan CHAT pada variabel Telegram berprefiks yang sesuai hanya untuk tujuan yang diotorisasi. Pesan satu arah dan pengiriman simulator berlabel [UJI]. Kanal ini opsional.

## Hasil pengujian 12–13 Desember 2026 WIB

Uji berjalan di Windows 11 dengan Flutter 3.50.3, Dart 3.14.3, Node.js 22.20.0, Fastify 5.12.9, Chrome headless 158.0.8127.109 dan Mosquitto 2.1.4. Analisis Dart bersih. Sebanyak 15 tes Flutter dan 21 tes backend lulus. Empat kelompok uji MQTT menggunakan broker TLS lokal dan perangkat virtual. Pengujian email, Telegram, USB dan proksi Render menggunakan pengganti lokal. Belum ada pengiriman eksternal.

Dari folder `backend` setelah instalasi dependensi, jalankan:

```powershell
npm.cmd test
npm.cmd run qa:flutter
npm.cmd run qa:ux
npm.cmd run qa
# Jika mosquitto, mosquitto_passwd dan openssl ada di PATH
npm.cmd run qa:mqtt
# Jika Mosquitto dipasang portabel, isi MOSQUITTO_BIN dengan lokasi program
```

| ID | Lulus di simulasi | Belum diuji |
|---|---|---|
| T01 | Tampilan Flutter pada lebar 320, 360, 390, 430, 568, 768, 1024 dan 1440. Tes widget 320 mencakup lima halaman dengan teks 200% | Zoom sistem dan HP fisik |
| T02 | Normal, pemanasan, api saat pemanasan, gangguan sensor, jam tidak sinkron, ADC tidak valid dan celah grafik | Sensor nyata |
| T03 | Gas, api, alarm gabungan dan pemulihan insiden lewat MQTT QoS 1 dengan perangkat virtual | Pemicu nyata pada ESP32, buzzer dan relay |
| T04 | Offline, data kedaluwarsa, Last Will dan koneksi ulang broker dengan perangkat virtual | Wi-Fi diputus saat alarm lokal |
| T05 | Reboot virtual, alarm terkunci, izin uji dicabut dan SQLite mulai kembali | NVS, brownout dan level GPIO saat boot |
| T06 | Uji buzzer, relay dan STOP dalam simulasi, termasuk dialog, batas waktu dan penguncian | Durasi bunyi atau perubahan kontak listrik |
| T07 | Deduplikasi, sesi salah, kedaluwarsa, respons terlambat, reconnect tanpa mengirim ulang perintah | Firmware menerima paket dalam kondisi meja |
| T08 | Peran, CSRF, Origin, logout SSE, Fastify HTTPS, kredensial MQTT, CA yang tidak dipercaya dan ACL topik di loopback | HTTPS, akun dan jaringan LAN lokasi uji |
| T09 | ACK dicatat sekali dan keluaran alarm tetap aktif | Konfirmasi buzzer fisik |
| T10 | Banner, deduplikasi, TTL, retry, payload terenkripsi VAPID, penerima tiruan dan tautan insiden | Pengiriman OS saat di depan/latar belakang, email, Telegram, Android dan iPhone |
| T11 | Interaksi keyboard, sentuhan emulasi, semantik Chrome dan reduced motion | Pembaca layar dan sentuhan perangkat fisik |
| T12 | Status posisi katup tidak terukur dan tolok ukur lokal pada pratinjau simulasi | Latensi ESP32, kontak relay, notifikasi pada perangkat |

Di Chrome, 22 pemeriksaan tampilan dan 11 interaksi lulus tanpa galat JavaScript. Sembilan kelompok pemeriksaan UX mencakup data lama, pemulihan insiden, filter, grafik, animasi, layar kecil, tautan detail dan izin. Pada layar 320×568, awal grafik berada di y=490 dan navigasi dimulai di y=507. Gulir untuk melihat grafik penuh. Hasil uji dapat dibuat ulang ke folder `qa-output` melalui perintah di atas. Kecepatan dan penerimaan notifikasi pada HP fisik belum diukur.

### Batas verifikasi

- **Firmware lulus kompilasi.** Profil Arduino IDE mengikuti sketch. Model board fisik, port aktual dan konfigurasi meja masih perlu dipastikan. Belum ada flash, pengujian GPIO, reboot fisik atau uji jaringan dari board.
- **Flutter Web tersedia di ZIP.** Saat pemeriksaan rilis, peninjauan otomatis menghentikan jalur build standar karena ada permintaan telemetri Visual Studio yang tidak diperlukan. Bundel dibuat dengan kompiler Dart lokal dan CanvasKit dari SDK Flutter. Runner Flutter di Chrome juga mengalami timeout pada sesi sebelumnya. Tes widget menggunakan runner lokal dan pengujian Chrome menggunakan bundel rilis.
- **Notifikasi eksternal belum diuji.** Uji pengiriman ke Android atau iPhone perlu origin HTTPS yang dipercaya, VAPID dan persetujuan browser. Email dan Telegram memerlukan konfigurasi serta tujuan yang diotorisasi.

Referensi teknis untuk tahap lanjutan meliputi [Arduino CLI](https://docs.arduino.cc/arduino-cli/getting-started/), [MQTT Arduino](https://github.com/256dpi/arduino-mqtt), [Mosquitto](https://mosquitto.org/man/mosquitto-conf-5.html), [WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), [OWASP CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) dan [panduan keselamatan PERC](https://propane.com/safety/important-propane-safety-information/).
