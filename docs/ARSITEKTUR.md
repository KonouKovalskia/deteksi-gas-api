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
- Server menyimpan state terakhir, sampel 15 menit, kejadian, insiden, dan perintah terakhir di memori + `backend/state/live.json` (live) atau memori saja (demo).
- Dashboard membuka koneksi SSE `/api/stream`; setiap telemetri/perubahan langsung di-push ke semua klien.

## Protokol perangkat (`POST /api/alat`)

Header wajib: `X-Kunci-Alat: <KUNCI_ALAT>` dan `Content-Type: application/json`.

Contoh body telemetri (v2.2):

```json
{
  "fw": "2.2.0", "id": "esp32-01",
  "gas": 912, "gasBaseline": 900, "gasDelta": 12, "gasMargin": 150, "gasEnabled": true,
  "api": 4095, "flameThreshold": 1500, "flameEnabled": false,
  "warmup": false, "warmupLeft": 0,
  "adaGas": false, "adaApi": false, "bahaya": false,
  "buzzerMuted": false, "buzzerNyala": false,
  "valveTutup": false, "valveManual": false,
  "uptime": 120, "rssi": -58, "ip": "192.168.1.50", "ssid": "RumahNet",
  "cmdId": 0, "cmdOk": true
}
```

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
| `GET /api/samples?range=1m\|5m\|15m` | sesi | Sampel sensor untuk grafik |
| `GET /api/stream` | sesi | SSE event `state` setiap perubahan + heartbeat 15 detik |
| `POST /api/command` | operator | `{cmd}` → 202 / 409 dengan pesan jelas |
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

- Firmware menyimpan konfigurasi di NVS: namespace `wifi` key `jaringan` (`{char nama[33]; char sandi[64];}` — kompatibel firmware lama), namespace `lpg` key `kunci`, `server`, `baseline`.
- Hotspot `LPG-Guard-Setup` (AP+STA, IP `192.168.4.1`) menjalankan WebServer (`/`, `/scan`, `/save`) + DNSServer captive portal. Halaman setup ada di `setup_page.h`; font Plus Jakarta Sans & Barlow Condensed di-embed sebagai data URI agar tampil sama seperti dashboard tanpa internet.
- Perintah `wifi_setup` ditunggu sampai ack POST selesai baru ESP32 masuk mode AP, sehingga dashboard menerima konfirmasi berhasil sebelum perangkat offline.
- Event kontrol dari dashboard mencatat pelaku, mis. “Buzzer dimatikan (oleh operator melalui dashboard)” yang tampil di panel Notifikasi.
- Pemicu: belum ada Wi-Fi, gagal connect 25 detik saat boot, Wi-Fi putus > 60 detik, 3× HTTP 401 (kunci salah), perintah `wifi_setup` (ditunda 1,5 detik agar ack terkirim), atau serial `w`.
- Jika sedang bahaya, permintaan masuk mode setup ditunda sampai aman.

## Struktur data tersimpan (`backend/state/live.json`)

```json
{
  "latest": { "...telemetri + receivedAt": "..." },
  "lastSeen": 1797447905000,
  "samples": [{ "t": 1797447905000, "gas": 912, "api": 4095, "bahaya": false }],
  "events": [{ "id": "ev-1", "at": "...", "type": "alarm", "level": "ok", "title": "...", "detail": "..." }],
  "incidents": [{ "id": "inc-1", "startedAt": 1797447905000, "endedAt": 1797447910000, "causes": ["gas"] }],
  "lastCommand": { "id": 1797447905, "cmd": "mute", "ok": true },
  "nextEventId": 8,
  "nextIncidentId": 2,
  "nextCmdId": 1797447910
}
```

## Tes otomatis

`npm test` menjalankan `backend/test/server.test.js` dengan `node:test` dan jam palsu deterministik (16 tes): autentikasi/role, keamanan rahasia, validasi frame, sensor api nonaktif, alur bahaya → mute → pulih otomatis, kontrol katup, validasi perintah, offline/timeout, Origin, SSE, persistensi restart, insiden (termasuk reboot), `wifi_setup`, dan mode demo.
