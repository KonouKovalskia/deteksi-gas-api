# LPG Guard 2.4 • Uji meja tanpa LPG

Versi 2.4.1 build 2401 ini sudah di-merge ke `main`, aktif di Render, dan terpasang di ESP32 fisik (uji meja tanpa LPG: boot, Wi-Fi Iq jongkok, telemetri, pengaturan dari HP, NVS, buzzer test, kalibrasi). Build 2401 menambahkan debounce 150 ms pemicu api agar lonjakan noise sesaat tidak memicu alarm/buzzer baru setelah mute. Jangan gunakan prototipe sebagai sistem keselamatan LPG. Semua pengujian fisik perlu dilakukan tanpa LPG, gas korek, nyala api atau aliran bahan bakar. Gunakan simulasi masukan terkontrol di laboratorium.

## Urutan pemasangan

1. Ekspor Riwayat → Insiden → CSV dari dashboard lama sebelum deploy. Server menyimpan hingga 500 insiden, 40 terbaru dikirim lewat SSE, dan riwayat lengkap tersedia lewat `/api/incidents` (tombol ekspor CSV memuat semua). Bila `DATABASE_URL`/`DATABASE_URL_UNPOOLED` (Postgres/Neon) tersedia di environment, insiden, kejadian, dan antrean pengakuan otomatis disimpan ke tabel `lpg_guard_state` sehingga bertahan saat Render redeploy; tanpa itu data memakai `DATA_DIR` (`backend/state/live.json`) yang bersifat sementara di Render free. Untuk disk persisten gunakan DATA_DIR relatif dari folder backend ke direktori mount dan satu proses server.
2. Server lebih dahulu. Pada salinan Git yang bersih dengan commit dasar di atas, gunakan patch di luar folder sumber, atau pakai seluruh isi folder source. Jangan gabungkan kedua metode. Periksa perubahan terbaru tim sebelum merge.

```sh
git switch -c guard-24
git apply --check ../guard-24.patch
git apply ../guard-24.patch
npm ci
npm test
git add backend/src backend/test dashboard firmware tools .gitignore README.md MULAI.md Pasang-USB.cmd package.json package-lock.json
git commit -m "LPG Guard 2.4 controls, alarm acknowledgement and signed OTA"
git push -u origin guard-24
```

3. Review dan merge ke branch Render. Pertahankan KUNCI_ALAT, LIVE_OPERATOR_PASSWORD dan LIVE_VIEWER_PASSWORD. Pastikan Perangkat menampilkan Pengaturan perangkat. Firmware lama masih dapat mengirim data. Pasang backend terlebih dulu agar buzzer yang tertahan bisa diakui dari panel.
4. Di Windows, gunakan Node.js 22.13+ dan Arduino CLI atau Arduino IDE 2 dengan esp32 by Espressif Systems 3.3.7. Tutup Serial Monitor dan aplikasi lain yang memakai port. Ekstrak ZIP lalu jalankan Pasang-USB.cmd dari source. Pilih COM aktual. Jangan pilih hapus seluruh flash. Gunakan board DOIT ESP32 DEVKIT V1 4 MB dan partisi default dua slot. Pastikan daya sesuai rangkaian sebelum memasang USB. Skrip membuat kunci milikmu dan membangun ulang firmware. Jangan membagikan kunci privat di folder .lpg-guard dalam profil Windows. Cadangkan kunci privat di tempat aman. Kunci publik dari `ota-public.pem` sudah tertanam sebagai fallback di `backend/src/ota-public.js`; env `OTA_PUBLIC_KEY` di Render dapat menimpanya bila ingin rotasi kunci.
5. Cek Perangkat → versi 2.4.0, build 2400, Wi-Fi Iq jongkok, data baru, baseline lama dan margin +150. Konfigurasi yang pernah disimpan melalui 2.4 diutamakan. Saat pemanasan 60 detik deteksi gas belum aktif. Katup diperintahkan tertutup saat boot dan setelah alarm. Pastikan secara fisik perilaku relay aktif LOW, katup NC, buzzer dan sinyal analog. Status relay tidak mengukur posisi mekanis.
6. Catat sandi setup sekali lewat Serial Monitor 115200 dengan mengirim karakter tanda tanya (`?` menampilkan `SETUP-PASS ...`). Simpan lokal. Saat ganti jaringan dari HP pilih Perangkat → Ganti Wi-Fi, sambungkan ke LPG-Guard-Setup dengan sandi itu lalu buka http://lpg.guard (cadangan http://192.168.4.1). Gunakan jaringan 2,4 GHz. Profil utama sebelumnya dipertahankan sebagai cadangan saat berganti SSID. Tunggu SSID aktual dan waktu data baru di panel. Tidak perlu mengganti jaringan apabila sudah benar.

## Pengaturan dan insiden

Mode relatif menambahkan margin ke baseline. Untuk baseline 161, +150 berarti pemicu >311 dan pemulihan ≤281 selama 3 detik. +200 berarti >361. Absolut memakai angka langsung. Nilai ini parameter prototipe ADC, bukan konsentrasi gas terkalibrasi. Kalibrasi hanya di udara bersih. Rerata 60 sampel pada interval 500 ms memakai rentang maksimum 140 ADC dan selisih sesaat maksimum 70 untuk pemeriksaan stabilitas (disesuaikan dengan noise MQ-2 terukur pada perangkat aktual; tetap mensyaratkan jendela 30 detik penuh, bebas fault, dan nilai dekat rerata). Baseline manual dibatasi ±15 dari rerata. Jika +150 memicu alarm palsu berulang, evaluasi +200 berdasarkan data pengukuran; jangan menaikkan batas hanya untuk menyamarkan masalah wiring/daya. Periksa daya, ground dan pembagi tegangan dengan teknisi. Tren ditapis hanya untuk tampilan. Pemicu memakai rata-rata cepat enam pembacaan. Nilai api 4095 bisa menandakan sensor lepas.

Perangkat → Pengaturan perangkat. Tutup katup manual, tunggu sinyal stabil dan pastikan tidak ada alarm. Pilih relatif +150, baca pratinjau, Terapkan, tunggu konfirmasi dari ESP32. Muat dari alat membatalkan draf. Pratinjau bawaan tidak langsung menulis. Dashboard membatasi operasi ke operator. Tombol nada hanya memengaruhi buzzer pasif.

Riwayat → Insiden. Waktu selesai mengikuti pemulihan sensor. Buzzer fisik tetap aktif sampai Matikan Buzzer atau perintah serial m. Mute tidak menghapus insiden dan tidak membuka katup. Sumber baru memicu suara lagi. Perangkat menyimpan bit alarm yang belum diakui di NVS (`lpg/alarm`) dan antrean hingga 8 insiden offline yang selesai saat server tidak terjangkau (`lpg/incq` + `lpg/incSeq`): setiap record membawa ID unik, waktu epoch bila jam pernah tersinkron, pemicu, puncak delta gas, api terendah, status buzzer/katup, dan penanda waktu perkiraan. Setelah koneksi pulih, record dikirim pada telemetri berikutnya dan dideduplikasi server berdasarkan `deviceId:offlineId`; insiden dengan waktu tidak valid ditandai waktu perkiraan (waktu penerimaan server). Insiden yang dimulai offline lalu perangkat restart sebelum pulih tetap mengandalkan bit alarm NVS (waktu/puncak tidak terverifikasi). Insiden aktif yang tuntas offline tercatat lewat antrean. Riwayat lengkap hingga 500 insiden tersedia lewat `/api/incidents`; penyimpanan persisten memakai Postgres/Neon bila `DATABASE_URL` tersedia atau `DATA_DIR`. Suara browser terpisah dari buzzer fisik.

## Rilis berikutnya lewat Wi-Fi

Gunakan mesin dengan kunci privat awal. Naikkan nomor build setiap rilis, gunakan partisi dan target yang sama. Jangan gunakan ulang build 2400. Pembuatan paket memerlukan komputer, pemasangan lewat panel bisa dari HP.

```sh
node tools/release.mjs init 2401
arduino-cli compile --fqbn esp32:esp32:esp32doit-devkit-v1 --output-dir out firmware/deteksi_gas_web
node tools/release.mjs sign 2401 out/deteksi_gas_web.ino.bin
```

Pilih guard-2401.lpg pada Perangkat → Pembaruan firmware. ESP32 memeriksa versi, tanda tangan P-256 dan SHA-256 sebelum beralih slot. Kunci publik dari `ota-public.pem` sudah tertanam sebagai fallback di server (env `OTA_PUBLIC_KEY` tetap dapat menimpanya). Paket hanya tersedia di RAM server selama 5 menit. Jangan putus daya. Tunggu restart dan periksa nomor build setelah minimal 150 detik. Boot percobaan memerlukan Wi-Fi, respons HTTPS, katup terkunci, tanpa bahaya dan tanpa fault sensor. Jika gagal, firmware meminta rollback pada bootloader yang mendukungnya. Simpan akses USB untuk pemulihan. Uji rollback dan OTA pada board cadangan sebelum penggunaan. Jangan membagikan paket firmware atau kunci alat.

## Verifikasi

Jalankan npm test (26 tes), python backend/test/sensor.py dan g++ backend/test/alarm.cpp -o alarm-test lalu jalankan alarm-test. Sensor.py menggunakan fungsi keputusan asli dengan waktu dan ADC simulasi. Uji fungsi fisik memakai peralatan uji yang sesuai oleh personel kompeten. Pengujian hardware aktual (upload USB, boot, Wi-Fi, telemetri, pengaturan dari HP, NVS) dilakukan terpisah dan dicatat di laporan; pengujian gas/api dengan bahan bakar/nyala terbuka tidak dilakukan. Skrip Windows, tegangan, katup, buzzer fisik, daya putus, flash NVS serta OTA dan rollback nyata tetap perlu verifikasi fisik pada board yang sesuai.
