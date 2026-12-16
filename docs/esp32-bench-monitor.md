# LPG Guard — integrasi ESP32 mode meja uji

Firmware baru: `firmware/deteksi_gas_monitor/deteksi_gas_monitor.ino`. Ini alternatif monitoring untuk prototipe Kelompok 10, bukan pengganti firmware lama untuk sistem alarm.

## Hasil dan batasan

- Membaca ADC MQ-2 (AO GPIO34) dan sensor api (AO GPIO32) setiap siklus; mengirim frame sekitar 2 detik.
- Menampilkan ADC 0–4095, bukan ppm atau konsentrasi LPG. Sensor gas melewati penanda pemanasan awal 60 detik. Kedua sensor tetap berstatus belum diketahui sampai kalibrasi dan validasi terpisah.
- Buzzer pasif GPIO25 dan relay active-low GPIO27 dimatikan saat startup. Perintah layanan jarak jauh diabaikan. Pengujian komponen hanya dari serial lokal dengan pulsa sekitar 400 ms, tanpa beban, gas, atau solenoid pada relay.
- Backend mengenali `monitorOnly: true`, menonaktifkan kontrol dan tidak mengklaim posisi katup. Perangkat lama masih kompatibel.
- Bila backend memiliki insiden aktif dari firmware sebelumnya, mode monitor tidak boleh menghapusnya; server menolak frame monitor dengan HTTP 409 hingga status insiden diperiksa.
- Jangan menghubungkan prototipe ini ke tabung/selang LPG atau listrik PLN. Pengujian kalibrasi dan aktuasinya harus terpisah dari instalasi gas; valve memerlukan komponen dan penilaian keselamatan yang sesuai.

## Konfigurasi lokal dan upload

Salin `config.example.h` menjadi `private.h` di folder firmware baru. Isi SSID/password hotspot (2,4 GHz) dan, jika tersedia, KUNCI_ALAT dari pemilik Render. Jangan commit file private.h atau hasil build yang berisi rahasia. Pilih DOIT ESP32 DEVKIT V1, Espressif core 4.0.0, port sesuai komputer, baud 115200.

KUNCI_ALAT merupakan token untuk autentikasi HTTPS yang harus sama dengan environment variable Render, bukan kata sandi dashboard atau Wi-Fi. Dengan kunci kosong, ESP32 tetap tersambung Wi-Fi, tetapi tidak melakukan pengiriman HTTPS. HTTPS menggunakan sertifikat CA dan tidak mematikan verifikasi TLS. Firmware memeriksa autentikasi tanpa menyimpan data (payload kosong ditolak HTTP 400) dan menunggu /healthz menyatakan benchMonitor: 1. Firmware tidak mengirim telemetri monitoring ke backend lama yang tidak memahami status sensor belum dikalibrasi.

## Pengujian meja

1. Pastikan tidak ada gas/tabung atau beban relay, dan pemetaan/tegangan sensor sudah diperiksa.
2. Setelah upload lihat serial pada baud 115200: `ADC gas=... api=... warming=... wifi=...`. Jika Wi-Fi OFF, diagnostik `WiFi target visible=YES/NO` memeriksa SSID yang dikonfigurasi tanpa menampilkan kata sandi. `WiFi reconnect; status=... reason=...` melaporkan kode putus sambungan. Pastikan hotspot 2.4 GHz aktif dan SSID tidak tersembunyi.
3. Untuk data asli lewat USB: tutup Serial Monitor, login sebagai operator di dashboard Chrome/Edge, pilih Perangkat → USB dan Wi-Fi → Sambungkan, pilih port USB. Tab harus tetap terbuka. Dashboard membutuhkan revisi backend ini agar mode monitor tidak digambarkan sebagai katup.
4. Jika KUNCI_ALAT tersedia, isi secara lokal, upload kembali dan verifikasi status HTTPS auth. Setelah patch backend ini diterapkan dan Render selesai deploy, firmware otomatis mulai mengirim data langsung HTTPS jika /healthz mengumumkan benchMonitor: 1. Wi-Fi yang sukses mengirim data memiliki prioritas atas USB.
5. Pengujian lokal buzzer dan relay hanya pada rangkaian tanpa beban. Perintah serial `BENCH BUZZER` atau `BENCH RELAY` memulai pulsa singkat; `BENCH STOP` menghentikan. Lihat/dengar komponen secara fisik; data software adalah perintah, bukan sensor umpan balik.

## Tahap berikutnya

- Tafsirkan nilai ADC dari perangkat asli; verifikasi saturasi dan baseline, karakteristik sensor, pemanasan, dan kalibrasi menggunakan metode yang aman.
- Uji alarm lokal terpisah dari mekanisme cloud.
- Sebelum fitur kontrol kelistrikan/solenoid diaktifkan, ganti akun demo dengan sandi kuat; evaluasi desain rangkaian, keadaan aman saat boot/putus daya, dan feedback posisi katup. Jangan melakukan pengujian gas sungguhan dengan relay elektronik terbuka.
