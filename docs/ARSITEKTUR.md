# Arsitektur LPG Guard

## Alur data

```
Sensor MQ-2 (GPIO34) ─┐
                      ├─► ESP32 (alarm lokal, buzzer, relay) ──HTTP POST /api/alat──► Server Node.js (Render)
Sensor KY-026 (GPIO32)┘             ▲                                                    │
                                   │  balasan berisi perintah (mute, katup, wifi_setup)  │ SSE /api/stream
                                   └────────────────────────────────────────────────────┤
                                                                                        ▼
                                                                                 Dashboard web (HP/laptop)
```

- Semua keputusan alarm (bahaya, mute, katup, buzzer) dijalankan di ESP32 sehingga tetap bekerja saat internet mati.
- Server menyimpan state terakhir, sampel mentah 15 menit, arsip agregat per menit hingga 24 jam, kejadian, insiden, dan perintah terakhir di memori + `backend/state/live.json` (live) atau memori saja (demo). Langganan Web Push dan kunci VAPID disimpan di `backend/state/push.json`.
- Dashboard membuka koneksi SSE `/api/stream`; setiap telemetri/perubahan langsung di-push ke semua klien. Grafik rentang panjang (1j/6j/24j) mengambil `/api/samples?range=...` yang digabung dari arsip menit + sampel mentah lalu di-downsample (maks ±480 titik).
- Notifikasi push: `store.log()` memanggil hook `push.sendEvent()` untuk kejadian penting (bahaya, pulih, buzzer, katup manual, kalibrasi, perintah gagal, perangkat terputus/reboot); service worker `dashboard/sw.js` menampilkan notifikasi dan membuka dashboard saat diketuk.

## Protokol perangkat (`POST /api/alat`)

Header wajib: `X-Kunci-Alat: <KUNCI_ALAT>` dan `Content-Type: application/json`.

Contoh body telemetri (v2.3):

```json
{
  "fw": "2.3.0", "id": "esp32-01",
  "gas": 912, "gasBaseline": 900, "gasDelta": 12, "gasMargin": 400, "gasEnabled": true,
  "api": 4095, "flameThreshold": 1500, "flameEnabled": true,
  "warmup": false, "warmupLeft": 0,
  "adaGas": false, "adaApi": false, "bahaya": false,
  "buzzerMuted": false, "buzzerNyala": false,
  "valveTutup": false, "valveManual": false, "relayNyala": true,
  "uptime": 120, "rssi": -58, "ip": "192.168.1.50", "ssid": "Iq jongkok",
  "cmdId": 0, "cmdOk": true
}
```

- `flameEnabled` selalu `true` pada firmware v2.3+ (plug-and-play). Saat KY-026 dicopot, `bacaApi()` memakai pull-up internal untuk mendeteksi pin melayang dan melaporkan `api: 4095` (aman), sehingga tidak ada alarm palsu; saat sensor dipasang, pembacaan ADC asli dipakai.
- `relayNyala` = status relay fisik (`!valveTutup`): `true` = relay aktif/katup terbuka, `false` = relay OFF/katup tertutup (fail-safe untuk solenoid NC dengan `RELAY_ACTIVE_LOW = true`). Server tetap kompatibel dengan firmware lama yang tidak mengirim `relayNyala` (fallback `!valveTutup`).

Balasan server:

```json
{ "cmd": "mute", "id": 1797447905 }
```

atau `{ "cmd": null, "id": 0 }` bila tidak ada perintah. Perangkat mengeksekusi perintah, lalu menyertakan `cmdId` dan `cmdOk` pada telemetri berikutnya sebagai konfirmasi (ack). Server menandai perintah selesai saat `cmdId` cocok.

Perintah yang didukung: `mute`, `unmute`, `valve_close`, `valve_open`, `buzzer_test`, `calibrate`, `wifi_setup`.

Aturan perintah:

| Perintah | Syarat |
| --- | --- |
| `mute` | Perangkat online, sedang bahaya, belum di-mute |
| `unmute` | Perangkat online, sedang bahaya, sedang di-mute |
| `valve_close` | Perangkat online, katup masih terbuka |
| `valve_open` | Perangkat online, tidak sedang bahaya, katup tertutup |
| `buzzer_test` | Perangkat online, tidak sedang bahaya |
| `calibrate` | Sensor gas aktif, tidak pemanasan, tidak bahaya |
| `wifi_setup` | Perangkat online, tidak sedang bahaya |

Satu perintah menunggu (pending) pada satu waktu; timeout 8 detik bila perangkat tidak mengonfirmasi. Perangkat mengirim telemetri tiap ±1 detik dan langsung saat ada perubahan penting, sehingga perintah biasanya sampai < 1 detik setelah dikirim.

## Status turunan di dashboard

| Status | Kondisi |
| --- | --- |
| `never` | Belum ada telemetri |
| `offline` | Tidak ada telemetri > 8 detik (server menandai terputus) |
| `danger` | Online, `bahaya && !buzzerMuted` |
| `danger-muted` | Online, `bahaya && buzzerMuted` |
| `warmup` | Online, `warmup && !bahaya` |
| `safe` | Online, tidak bahaya, tidak pemanasan |

## API dashboard

| Metode & path | Auth | Fungsi |
| --- | --- | --- |
| `GET /api/session` | publik | Info sesi saat ini, mode demo, lokasi, device id |
| `POST /api/login` | publik | `{username, password}` → cookie `lpg_session` HttpOnly |
| `POST /api/logout` | sesi | Hapus sesi, tutup SSE |
| `GET /api/state` | sesi | Snapshot lengkap: device, telemetry, command, events (80), incidents (40), summary, demoScenario |
| `GET /api/samples?range=1m\|5m\|15m\|1j\|6j\|24j` | sesi | Sampel sensor untuk grafik; rentang panjang memakai arsip bucket per menit + downsampling |
| `GET /api/stream` | sesi | SSE event `state` setiap perubahan + heartbeat 15 detik |
| `POST /api/command` | operator | `{cmd}` → 202 / 409 dengan pesan jelas |
| `GET /api/push/key` | sesi | Status push: `enabled`, `publicKey` VAPID, jumlah pelanggan total & milik user |
| `POST /api/push/subscribe` | sesi | Simpan/perbarui langganan PushManager (`{subscription}`) milik user |
| `POST /api/push/unsubscribe` | sesi | Hapus langganan berdasarkan `endpoint` |
| `POST /api/push/test` | sesi | Kirim notifikasi uji ke perangkat milik user (409 bila belum ada langganan, 502 bila pengiriman gagal) |
| `POST /api/demo/scenario` | operator (demo) | `{gas?, api?}` hanya mode demo |
| `POST /api/alat` | kunci alat | Telemetri perangkat → balasan perintah |
| `GET /healthz` | publik | Health check Render |

Keamanan: perbandingan kunci & sandi timing-safe, rate limit login, cookie HttpOnly SameSite=Lax (+ Secure di HTTPS), pemeriksaan Origin untuk request non-GET, validasi ketat field telemetri, CSP tanpa script inline.

## Insiden

Saat status berubah dari aman → bahaya, server membuka insiden (`inc-1`, `inc-2`, …) dan mencatat:

- `startedAt`, `endedAt`, `durationMs`
- `causes` (`gas`, `api`)
- `peakGas`, `peakGasDelta`, `minApi`
- `mutedDuring`, `valveClosed`, `closedByReboot`

Saat kembali aman, insiden ditutup otomatis. Jika perangkat restart di tengah bahaya, insiden lama ditutup dengan `closedByReboot: true` agar data tidak menggantung. Ringkasan hari ini (WIB) dihitung di `snapshot.summary`.

## Mode setup Wi-Fi perangkat

- Firmware menyimpan konfigurasi di NVS: namespace `wifi` key `jaringan` (utama) dan `jaringan2` (cadangan), keduanya `{char nama[33]; char sandi[64];}` — kompatibel firmware lama; namespace `lpg` key `kunci`, `server`, `baseline`.
- Saat menyimpan Wi-Fi baru lewat portal, profil utama lama otomatis digeser ke `jaringan2`. Saat boot, firmware mencoba utama ±14 detik lalu cadangan ±14 detik; bila keduanya gagal, masuk mode setup. Saat koneksi terputus, firmware mencoba berpindah profil setelah ±20 detik dan membuka mode setup setelah 60 detik.
- Hotspot `LPG-Guard-Setup` (AP+STA, IP `192.168.4.1`) menjalankan WebServer (`/`, `/scan`, `/save`) + DNSServer captive portal wildcard. Endpoint probe captive portal (Android `/generate_204`, iOS `/hotspot-detect.html`, Windows `/connecttest.txt`, dll.) diarahkan 302 ke `http://lpg.guard/` agar halaman setup terbuka otomatis; `http://lpg.guard` juga resolve ke portal karena DNS wildcard. Halaman setup ada di `setup_page.h`; font Plus Jakarta Sans & Barlow Condensed di-embed sebagai data URI agar tampil sama seperti dashboard tanpa internet.
- Perintah `wifi_setup` ditunggu sampai ack POST selesai baru ESP32 masuk mode AP, sehingga dashboard menerima konfirmasi berhasil sebelum perangkat offline.
- Event kontrol dari dashboard mencatat pelaku, mis. “Buzzer dimatikan (oleh operator melalui dashboard)” yang tampil di panel Notifikasi.
- Pemicu mode setup: belum ada Wi-Fi, gagal connect kedua profil saat boot (±28 detik), Wi-Fi putus > 60 detik, 3× HTTP 401 (kunci salah), perintah `wifi_setup` (ditunda agar ack terkirim), atau serial `w`.
- Jika sedang bahaya, permintaan masuk mode setup ditunda sampai aman.

## Pembaruan v2.4 (pengaturan, alarm terkunci, insiden offline, OTA)

- **Telemetri protokol 1** menambahkan `pendingAlarm` (bitmask alarm belum diakui), `cfg` (15 nilai pengaturan), `stable`, `fault`, `filtered`, `build`, `otaReady`, `progress`, dan opsional `rec` (satu record antrean insiden offline: `id,start,end,peakDelta,minApi,causes,flags`). Server memvalidasi `cfg` dengan `dashboard/guard.js` dan menyimpan `rec` sebagai insiden ber-`source: offline` yang dideduplikasi lewat `deviceId:offlineId`; `rec` tidak disimpan di `telemetry.latest`.
- **Perintah baru**: `configure` (payload 31 int: baseline + cfg lama + cfg baru) dan `ota` (payload build) — dikirim lewat balasan `/api/alat` sebagai `payload: [...]`; firmware mengonfirmasi dengan `cmdId/cmdOk`. `calibrate` mendukung `{manual: nilai}`.
- **Endpoint baru**: `GET /api/incidents?limit=...` (semua insiden hingga 500), `POST /api/firmware` (operator mengunggah paket `.lpg` max 3 MB, diverifikasi ECDSA P-256 + SHA-256 + build lebih tinggi, disimpan di RAM 5 menit), `GET /api/image?build=...` (hanya dengan `X-Kunci-Alat`, mengunduh paket untuk ESP32). Kunci publik memakai env `OTA_PUBLIC_KEY` atau fallback `backend/src/ota-public.js` (kunci publik pemilik; private key di luar repo).
- **Insiden** kini menyimpan `deviceId`, `gasDetected`, `apiDetected`, `kind`, `active`, `source` (`sensor`/`offline`), `buzzerLatched`, `acknowledgedAt`, `acknowledgedBy`, `recovered`, `estimatedTime`, `offlineId`; batas penyimpanan 500 insiden. Snapshot SSE tetap mengirim 40 terbaru agar ringan; dashboard memuat riwayat lengkap lewat `/api/incidents`.
- **Persistensi**: file `backend/state/live.json` + opsional Postgres/Neon (`DATABASE_URL`/`DATABASE_URL_UNPOOLED`) ke tabel `lpg_guard_state` untuk insiden, kejadian, dan antrean pengakuan. `/healthz` melaporkan `persistence: postgres|file|memory`.
- **NVS firmware**: `wifi/jaringan`, `wifi/jaringan2`, `lpg/kunci`, `lpg/server`, `lpg/baseline`, `lpg/cfg1` (Settings 15 int), `lpg/alarm` (bitmask pending), `lpg/apPass` (sandi hotspot setup acak), `lpg/incSeq` + `lpg/incq` (antrean insiden offline hingga 8 record).
- **Setup Wi-Fi v2.4**: hotspot `LPG-Guard-Setup` memakai WPA2 dengan sandi acak (tampil via Serial `?`); captive portal tetap redirect probe ke `http://lpg.guard/`. Mode setup ditolak saat bahaya/alarm belum diakui/pembaruan berlangsung.
- **OTA**: build 2400+, partisi default dua slot (`ota_0`/`ota_1`), boot trial `ESP_OTA_IMG_PENDING_VERIFY` ditandai valid setelah ≥95 detik bila `verifiedLink` HTTPS, Wi-Fi tersambung, tidak bahaya, tidak fault, katup tertutup; rollback dipicu setelah 150 detik bila gagal (bootloader core 3.3.7 mendukung rollback).

## Struktur data tersimpan (`backend/state/live.json`)

```json
{
  "latest": { "...telemetri + receivedAt": "..." },
  "lastSeen": 1797447905000,
  "samples": [{ "t": 1797447905000, "gas": 912, "api": 4095, "bahaya": false }],
  "buckets": [{ "t": 1797447840000, "gasSum": 48600, "gasCount": 54, "apiSum": 221130, "apiCount": 54, "bahaya": false }],
  "events": [{ "id": "ev-1", "at": "...", "type": "alarm", "level": "ok", "title": "...", "detail": "..." }],
  "incidents": [{ "id": "inc-1", "startedAt": 1797447905000, "endedAt": 1797447910000, "causes": ["gas"] }],
  "lastCommand": { "id": 1797447905, "cmd": "mute", "ok": true },
  "nextEventId": 8,
  "nextIncidentId": 2,
  "nextCmdId": 1797447910
}
```

## Tes otomatis

`npm test` menjalankan `backend/test/server.test.js` dengan `node:test` dan jam palsu deterministik (26 tes): autentikasi/role, keamanan rahasia, validasi frame, kompatibilitas firmware lama, alur bahaya → mute → pulih, kontrol katup, validasi perintah, offline/timeout, Origin, SSE, persistensi file & cloud, insiden (termasuk reboot & pengakuan), `wifi_setup`, mode demo, notifikasi push, rentang grafik panjang, pengaturan/OTA, antrean insiden offline + deduplikasi, serta endpoint riwayat insiden. Ditambah simulasi keputusan sensor (`backend/test/sensor.py`) dan alarm (`backend/test/alarm.cpp`).

## Notifikasi push (Web Push)

- Dependensi `web-push` membuat kunci VAPID (atau memakai env `LIVE_VAPID_PUBLIC`/`LIVE_VAPID_PRIVATE`/`LIVE_VAPID_SUBJECT`) dan mengirim payload JSON ke endpoint PushManager. Kunci + langganan disimpan di `backend/state/push.json` (diabaikan git).
- Browser mendaftarkan service worker `/sw.js` (scope root). `PushManager.subscribe` memakai kunci publik dari `/api/push/key`; langganan dikirim ke `/api/push/subscribe` dengan cookie sesi. Saat dashboard dibuka, klien otomatis menyinkronkan ulang langganan (dan membuat ulang jika kunci VAPID server berubah karena restart Render).
- Kategori notifikasi penting dikirim dengan `urgency: high` (bahaya) dan `tag` unik kejadian; event rutin (pemanasan, sensor gas siap, perangkat terhubung, auto-valve) disaring agar tidak spam. Langganan yang kedaluwarsa (HTTP 404/410) dihapus otomatis.
- iOS 16.4+ hanya mengizinkan Web Push pada PWA yang dipasang ke Layar Utama (Safari → Bagikan → Tambah ke Layar Utama) dan diakses lewat HTTPS; UI mendeteksi kondisi ini dan menampilkan panduan.
