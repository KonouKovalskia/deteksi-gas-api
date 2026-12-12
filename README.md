# Dashboard Deteksi Gas dan Api

Tugas besar Pemrograman IoT, Kelompok 10. ESP32 mengirim data sensor ke server Node.js, server menyimpannya ke PostgreSQL (Neon), dan dashboard menampilkannya.

## Deploy

1. **Neon:** buat project baru (region Singapore), lalu salin connection string. Tabel dibuat otomatis oleh server.
2. **Render:** New > Web Service > pilih repo ini. Region Singapore, plan Free.
   - Build command: `npm install`
   - Start command: `npm start`
3. Di Render, isi menu Environment:
   - `DATABASE_URL`: connection string dari Neon
   - `KUNCI_ALAT`: teks acak minimal 16 karakter, misalnya hasil `openssl rand -hex 16`
   - `PASSWORD_ADMIN`: password tombol valve, minimal 8 karakter

## Coba di laptop

Salin `.env.example` menjadi `.env`, isi nilainya, lalu:

    npm install
    npm start
    npm run simulasi

`npm run simulasi` berpura-pura menjadi ESP32. Data simulasi ikut tersimpan di database, jadi jangan dipakai sebagai hasil pengujian. `npm test` menjalankan tes.

## Upload ke ESP32

1. Buka file `.ino` di Arduino IDE, pilih board DOIT ESP32 DEVKIT V1. Tidak perlu library tambahan.
2. Isi `WIFI_SSID`, `WIFI_PASSWORD`, `SERVER_URL`, dan `KUNCI_ALAT`. WiFi harus 2,4 GHz tanpa halaman login.
3. Nyalakan alat di udara bersih. Nilai awal gas diambil setelah pemanasan 60 detik.
4. Kalau alarm terlalu sensitif atau kurang sensitif, ubah `GAS_MARGIN` dan `FLAME_THRESHOLD`.

## Daftar tes

| Skenario | Hasil yang diharapkan |
|---|---|
| Normal | Dashboard "Aman", valve terbuka |
| Gas | Buzzer putus-putus, relay menutup, dashboard "Kebocoran gas" |
| Api | Buzzer terus-menerus, relay menutup, dashboard "Api terdeteksi" |
| Reset saat masih bahaya | Ditolak |
| Tutup valve dari dashboard | Relay menutup tanpa alarm |
| WiFi dimatikan, lalu beri gas | Buzzer dan relay tetap bekerja, dashboard "Alat offline" |

## Batasan

- Siapa pun yang punya link bisa melihat kondisi. Mengontrol valve butuh password.
- Server Render gratis tidur saat sepi dan butuh sekitar satu menit untuk bangun.
- Jangan biarkan alat menyala terus sebulan penuh, karena database Neon gratis punya batas jam aktif.
- Batas percobaan login (10 kali salah per menit) berlaku untuk semua pengunjung sekaligus.
