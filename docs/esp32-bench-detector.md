# LPG Guard — detektor prototipe terintegrasi

Mode ini memperluas firmware monitor yang sudah berfungsi melalui Wi-Fi/HTTPS dan USB. Logika berasal dari sketch awal tim: sensor gas GPIO34 melalui pembagi tegangan, sensor api GPIO32, buzzer pasif GPIO25, relay GPIO27 active-low. **Hanya untuk meja praktikum terisolasi tanpa LPG dan tanpa beban relay; bukan alat keselamatan tersertifikasi. Jangan memakai korek, melepaskan gas, atau memasang katup untuk pengujian.**

## Langkah deployment
1. Deploy backend dari main dan konfirmasi `/healthz` berisi `benchMonitor:1` dan `benchDetector:1`. Firmware sebelumnya terus didukung.
2. Di Arduino IDE, buka `firmware/deteksi_gas_detector/deteksi_gas_detector.ino` untuk board ESP32 DOIT DevKit V1. Salin `config.example.h` ke `private.h` **lokal**; masukkan Wi-Fi dan kunci alat yang sama seperti Render. Jangan commit private.h. Wi-Fi yang sebelumnya disimpan firmware monitor tetap dipakai.
3. Setelah pemeriksaan bahwa meja tidak terhubung LPG atau beban relay, set `DETECTOR_BENCH_ENABLED=true` pada private.h, bukan pada config.example.h. Verifikasi wiring, tegangan AO kedua sensor aman bagi ADC ESP32, polaritas buzzer dan relay benar, dan relay de-energized.
4. Kompilasi dan unggah melalui Arduino IDE. Tutup sambungan USB dashboard sebelum upload atau Serial Monitor. Tunggu pemanasan minimal 60 detik untuk **referensi demonstrasi**, bukan kalibrasi pabrikan penuh. Buka Serial Monitor 115200. Sensor yang belum diperiksa tetap unknown. Pembacaan persisten 0/4095 dianggap fault.
5. Hanya dengan referensi lingkungan bersih yang sudah dipastikan, input listrik aman, dan ADC stabil, gunakan perintah serial lokal `DETECT CAL GAS` dan `DETECT CAL API` untuk menyimpan referensi prototipe masing-masing. Jangan kalibrasi saat ada indikasi bahaya. Jika ditolak, jangan ubah ambang untuk memaksa status siap; periksa wiring/tegangan/sensor. Ambang demonstrasi dari sketch awal (gas relatif +150 ADC, api <1500 ADC) dan histeresis 30 ADC bukan ppm atau validasi fisik.
6. Cek dashboard sumber ESP32, timestamp baru, dan diagnostik. Gunakan tes otomatis dengan nilai virtual untuk memeriksa jalur alarm, **bukan gas dan api aktual**.

## Perilaku
| Kondisi | Perilaku |
|---|---|
| Pemanasan / belum dikalibrasi | Tidak mengklaim kondisi aman; nilai ADC tersedia |
| Indikasi gas | Notifikasi indikasi kebocoran gas, alarm latched, buzzer gas |
| Indikasi api | Notifikasi api terdeteksi, buzzer prioritas api |
| Gabungan / eskalasi | Satu insiden; notifikasi kombinasi |
| ADC 0/4095 berulang | Gangguan sensor, notifikasi diagnostik, bukan kondisi aman |
| ESP32 terputus | Status offline; notifikasi setelah batas stale/offline backend |
| Pembacaan kembali di bawah ambang | Alarm tetap terkunci; tidak otomatis pulih |
| Pemeriksaan lokal selesai | `DETECT RESET` hanya jika kedua kanal siap dan stabil bebas indikasi >=5 detik; tidak membuka katup |
| Reboot/Wi-Fi terputus | Alarm lokal tetap disimpan NVS selama penyimpanan bekerja; notifikasi dikirim saat data kembali |
| Gagal menyimpan | Fault, backend tidak menghapus insiden |
| Relay | De-energized; tidak ada perintah remote untuk membuka/menutup; posisi katup tidak diketahui |

Buzzer diperintahkan lokal tanpa menunggu jaringan. Notifikasi diteruskan oleh backend melalui Telegram/email/Web Push bila memang dikonfigurasi. Tidak ada token bot dalam firmware. Pesan detektor bertanda [PROTOTIPE]. Tautan dan status notifikasi tersedia pada dashboard. Notifikasi tidak dijamin ketika internet/backend padam; periksa status dan antrean penerimaan. Tidak ada klaim posisi katup fisik.

## Tes software
`node --experimental-test-isolation=none --test backend/test/*.test.js`
Menguji sensor gas, api, eskalasi, fault, putus koneksi, penolakan ACK/kontrol, reset lokal, deduplikasi, serta gateway Telegram tiruan. Pengujian software bukan pengesahan alat untuk penggunaan LPG.
