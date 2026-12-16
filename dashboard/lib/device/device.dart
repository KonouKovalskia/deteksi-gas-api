part of '../main.dart';

String relay(dynamic o) => o?['relayEnergized'] == null
    ? 'Belum diketahui'
    : o['relayEnergized']
    ? 'Aktif'
    : 'Nonaktif';
const scenarios = {
  'normal': 'Normal',
  'warm-up': 'Pemanasan',
  'gas': 'Gas',
  'api': 'Api',
  'keduanya': 'Keduanya',
  'fault': 'Gangguan',
  'warm-fire': 'Api saat pemanasan',
  'clock': 'Jam tidak sinkron',
  'stale': 'Hentikan sampel',
  'offline': 'Putus',
  'reconnect': 'Sambungkan',
  'reboot': 'Reboot',
  'local-check': 'Pemeriksaan lokal',
  'arm': 'Izinkan uji lokal',
  'reject': 'Tolak perintah berikut',
  'timeout': 'Tanpa respons',
  'late': 'Respons terlambat',
};

class Device extends StatefulWidget {
  const Device({super.key});
  @override
  State<Device> createState() => _Device();
}

class _Device extends State<Device> {
  bool busy = false;
  String? reason(String type) => !store.operator
      ? 'Hanya operator'
      : store.stale
      ? 'Data perangkat tidak terkini'
      : busy
      ? 'Sedang memproses'
      : store.data['controls'][type];
  Future<void> command(String type) async {
    if (reason(type) != null) return;
    final impact = type == 'BUZZER_TEST'
        ? 'Buzzer berbunyi maksimal 2 detik.'
        : type == 'RELAY_TEST'
        ? 'Relay uji aktif maksimal 1 detik.'
        : 'Keluaran uji berhenti dan terkunci sampai tindakan lokal. Buzzer alarm tetap aktif.';
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        scrollable: true,
        title: Text(label(type)),
        content: Text(
          '$source · ${store.data['deviceId']} · ${store.data['location']}\n\n$impact\n\nKhusus meja tanpa gas dan tanpa beban, atau indikator tegangan rendah terverifikasi.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: const Text('Batal'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Konfirmasi'),
          ),
        ],
      ),
    );
    if (!mounted || ok != true) return;
    if (reason(type) != null) {
      notice(reason(type)!);
      return;
    }
    final id = unique();
    setState(() => busy = true);
    try {
      final c = await api('${store.device}/commands', 'POST', {
        'type': type,
        'requestId': id,
      });
      notice('${label(c['type'])} · ${label(c['status'])}');
    } catch (e) {
      notice(e);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> choose(String key) async {
    try {
      await api('/sim/scenario', 'POST', {'scenario': key});
      notice('Simulasi · ${scenarios[key]}');
    } catch (e) {
      notice(e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = store.t, c = store.data['command'], o = t?['outputs'];
    final diagnostic = box(
      col([
        flow([const Icon(Icons.sensors, color: blue), title('Diagnostik')]),
        gap,
        txt('$source · ${store.data['deviceId']} · ${store.linkLabel}'),
        if (store.stale) ...[
          small,
          txt('Kondisi saat ini belum diketahui', color: warn),
          if (t != null)
            note('Terakhir tercatat · ${store.ageLabel}')
          else
            note('Belum ada sampel dari perangkat.'),
        ],
        if (t != null) ...[
          small,
          note(
            'Firmware ${t['firmwareVersion'] ?? '—'} · Konfigurasi ${t['configRevision'] ?? '—'} · Sinyal Wi-Fi ${t['rssiDbm'] ?? '—'} dBm',
          ),
          note(
            'Lama menyala ${(t['uptimeMs'] ?? 0) ~/ 1000} dtk · Jam ${t['clockSynced'] == true ? 'sinkron' : 'belum sinkron'}',
          ),
          if (!store.stale)
            note(
              'Mode uji ${t['capabilities']['benchMode'] == true ? 'aktif' : 'nonaktif'} · Izin lokal ${t['capabilities']['benchArmed'] == true ? 'aktif' : 'terkunci'}',
            ),
          gap,
          for (final k in ['gas', 'flame'])
            txt(
              '${label(k)} · ${store.stale ? 'terakhir' : label(t[k]['health'])} · ${t[k]['rawAdc'] ?? '—'} ADC · ambang ${t[k]['thresholdAdc'] ?? '—'}',
            ),
          note(
            'Acuan gas ${t['gas']['baselineAdc'] ?? '—'} ADC · Ada catatan yang terlewat ${t['overflow'] == true ? 'ya' : 'tidak'}',
          ),
          if (t['storageFault'] == true)
            txt('Penyimpanan bermasalah', color: warn),
          gap,
          if (store.stale)
            txt(
              'Keluaran terakhir · Buzzer ${label(o?['buzzer']).toLowerCase()} · Relay ${relay(o).toLowerCase()}',
              color: muted,
            )
          else
            txt('Buzzer ${label(o?['buzzer'])} · Relay ${relay(o)}'),
        ],
        note(
          'Buzzer adalah alarm suara. Relay adalah sakelar listrik. Posisi katup tidak terukur.',
        ),
        action(
          'Atur alarm dan katup',
          () => go('/perangkat?tab=alarm'),
          icon: Icons.tune,
        ),
      ]),
    );
    final controls = box(
      col([
        flow([const Icon(Icons.tune, color: mint), title('Uji perangkat')]),
        small,
        if (c != null) ...[
          txt(
            '${label(c['type'])} · ${commandState(c, store.now)}${c['late'] == true ? ' · terlambat' : ''}',
            color: blue,
          ),
          note(
            '${c['name']} · ${clock(c['issuedAt'])} WIB · ${c['reason'] ?? 'Menunggu perangkat'}',
          ),
          if (c['status'] == 'APPLIED' &&
              c['type'] != 'OUTPUT_STOP' &&
              !store.stale &&
              o?['buzzer'] == 'off' &&
              o?['relayEnergized'] == false &&
              DateTime.parse(t!['receivedAt'])
                  .isAfter(DateTime.parse(c['updatedAt'])))
            note('Data terbaru · uji selesai'),
          gap,
        ],
        for (final type in ['BUZZER_TEST', 'RELAY_TEST', 'OUTPUT_STOP']) ...[
          flow([
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                side: BorderSide(
                  color: reason(type) != null
                      ? line
                      : type == 'OUTPUT_STOP'
                      ? coral.withAlpha(120)
                      : mint.withAlpha(105),
                ),
                minimumSize: const Size(48, 48),
                foregroundColor: type == 'OUTPUT_STOP' ? coral : mint,
              ),
              onPressed: reason(type) == null ? () => command(type) : null,
              icon: Icon(
                type == 'OUTPUT_STOP'
                    ? Icons.stop_circle_outlined
                    : type == 'BUZZER_TEST'
                    ? Icons.volume_up_outlined
                    : Icons.toggle_off_outlined,
              ),
              label: Text(label(type)),
            ),
            if (reason(type) != null)
              note(reason(type)!)
            else
              note(
                type == 'OUTPUT_STOP'
                    ? 'Mengunci uji hingga tindakan lokal'
                    : type == 'BUZZER_TEST'
                    ? 'Maksimal 2 detik'
                    : 'Maksimal 1 detik',
              ),
          ]),
          small,
        ],
      ]),
    );
    return col([
      flow([
        title('Perangkat'),
        action(
          'Alarm dan katup',
          () => go('/perangkat?tab=alarm'),
          icon: Icons.tune_rounded,
        ),
        action(
          'USB dan Wi-Fi',
          () => go('/perangkat?tab=wifi'),
          icon: Icons.usb,
        ),
        action(
          'Notifikasi',
          () => go('/perangkat?tab=notifikasi'),
          icon: Icons.notifications_outlined,
        ),
      ]),
      gap,
      if (MediaQuery.sizeOf(context).width >= 1024 && !tiny(context))
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(child: diagnostic),
              const SizedBox(width: 16),
              Expanded(child: controls),
            ],
          ),
        )
      else ...[
        diagnostic,
        gap,
        controls,
      ],
      gap,
      if (store.sim && store.operator)
        box(
          col([
            title('Skenario uji'),
            small,
            note(
              'Simulasi saja. Setelah alarm, pilih Normal, Pemeriksaan lokal, lalu Izinkan uji lokal.',
            ),
            gap,
            flow([
              for (final e in scenarios.entries)
                ActionChip(
                  label: txt(
                    e.value,
                    size: 13,
                    color: store.connected ? white : muted,
                  ),
                  onPressed: store.connected ? () => choose(e.key) : null,
                ),
            ]),
          ]),
        ),
    ]);
  }
}

class PushSettings extends StatefulWidget {
  const PushSettings({super.key});
  @override
  State<PushSettings> createState() => _PushSettings();
}

class _PushSettings extends State<PushSettings> {
  Json info = {};
  bool loading = false;
  @override
  void initState() {
    super.initState();
    update('status');
  }

  Future<void> update(String method) async {
    setState(() => loading = true);
    try {
      info = await api('#push', method);
      if (['email', 'telegram', 'test'].contains(method)) {
        notice(
          'Pesan [UJI] masuk antrean. Perbarui status untuk memeriksa hasil.',
        );
      }
    } catch (e) {
      if (info.isEmpty)
        info = {'reason': 'Status belum tersedia. Coba perbarui status.'};
      if (mounted)
        notice(
          e is ApiError && e.status != null
              ? e
              : 'Periksa koneksi dan izin browser.',
        );
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => box(
    col([
      action('Perangkat', () => go('/perangkat'), icon: Icons.arrow_back),
      title('Notifikasi'),
      gap,
      if (loading) const LinearProgressIndicator(),
      txt(info['reason'] ?? 'Memeriksa dukungan…'),
      note('Izin browser · ${permissionLabel(info['permission'])}'),
      small,
      txt('${info['delivery'] ?? '—'} · ${clock(info['at'], date: true)}'),
      note('Periksa layar HP untuk memastikan pesan sudah muncul.'),
      gap,
      flow([
        FilledButton(
          onPressed: loading || info['allowed'] != true || info['ready'] == true
              ? null
              : () => update('enable'),
          child: const Text('Aktifkan notifikasi'),
        ),
        action(
          'Kirim notifikasi uji',
          !loading && info['ready'] == true ? () => update('test') : null,
        ),
        action('Perbarui status', loading ? null : () => update('status')),
        if (info['registered'] == true)
          action('Lepas langganan', loading ? null : () => update('disable')),
      ]),
      gap,
      if (info['install'] == true)
        note(
          'Di iPhone atau iPad, buka Safari, pilih Bagikan lalu Tambahkan ke Layar Utama. Buka ikon LPG Guard dan ketuk Aktifkan notifikasi.',
        )
      else if (info['permission'] == 'denied')
        note(
          info['ios'] == true
              ? 'Buka Pengaturan → Notifikasi → LPG Guard, lalu izinkan notifikasi.'
              : 'Buka izin situs di browser, izinkan notifikasi lalu perbarui status.',
        )
      else if (info['allowed'] == true && info['ready'] != true)
        note(
          'Ketuk Aktifkan notifikasi, lalu setujui izin di browser bila diminta.',
        )
      else if (info['reason'] == 'VAPID belum dikonfigurasi')
        note(
          'Kunci Web Push perlu disiapkan di server. Peringatan di dashboard tetap tersedia.',
        ),
      gap,
      const Divider(),
      gap,
      title('Suara di tab ini'),
      action(
        'Pilih nada peringatan',
        () => go('/perangkat?tab=alarm'),
        icon: Icons.music_note_rounded,
      ),
      note(
        'Bunyi singkat saat insiden baru atau pemicu bertambah. Pengaturan ini berlaku sampai tab dimuat ulang.',
      ),
      action(
        info['sound'] == true
            ? 'Nonaktifkan suara tab'
            : 'Aktifkan dan dengarkan contoh',
        loading
            ? null
            : () => update(info['sound'] == true ? 'soundOff' : 'soundOn'),
        icon: Icons.volume_up_outlined,
      ),
      gap,
      title('Pengiriman dari server'),
      note('Tujuan ditentukan di server. Setiap tes ditandai [UJI].'),
      for (final channel in info['channels'] ?? []) ...[
        gap,
        txt(
          "${channel['key'] == 'email' ? 'Email' : 'Telegram satu arah'} · ${channel['enabled'] == true ? 'Dikonfigurasi' : 'Belum diatur'}",
          weight: FontWeight.w600,
        ),
        if (channel['enabled'] == true) ...[
          note("${channel['delivery']} · ${clock(channel['at'], date: true)}"),
          if (store.operator)
            action(
              channel['key'] == 'email'
                  ? 'Kirim email uji'
                  : 'Kirim Telegram uji',
              loading ? null : () => update(channel['key']),
              icon: Icons.send_outlined,
            ),
        ] else
          note(
            channel['key'] == 'email'
                ? 'Perlu alamat pengirim, penerima, dan kunci Resend.'
                : 'Perlu token bot dan tujuan yang diizinkan.',
          ),
      ],
      if (store.sim)
        note('Simulasi hanya memakai kanal uji. Pengaturan ESP32 terpisah.'),
    ]),
  );
}

class WifiSettings extends StatefulWidget {
  const WifiSettings({super.key});
  @override
  State<WifiSettings> createState() => _WifiSettings();
}

class _WifiSettings extends State<WifiSettings> {
  final network = TextEditingController(), password = TextEditingController();
  bool busy = false, verified = false, supported = false, saved = false;
  String? result;
  Json usb = {};
  bool linking = false;
  Timer? poll;

  @override
  void initState() {
    super.initState();
    checkSupport();
    usbStatus();
    poll = Timer.periodic(const Duration(seconds: 2), (_) => usbStatus());
  }

  Future<void> usbStatus() async {
    try {
      final next = await api('#usb', 'status');
      if (mounted) setState(() => usb = next);
    } catch (_) {}
  }

  Future<void> link(String action) async {
    if (linking) return;
    setState(() => linking = true);
    try {
      usb = await api('#usb', action);
    } catch (e) {
      notice(e);
    } finally {
      if (mounted) setState(() => linking = false);
    }
  }

  String? get usbBlocked => store.sim
      ? 'Mode simulasi tidak memakai USB.'
      : !store.operator
      ? 'Hanya tersedia untuk operator.'
      : usb['supported'] != true
      ? 'Gunakan Chrome atau Edge di laptop dengan HTTPS.'
      : null;

  Future<void> checkSupport() async {
    try {
      final data = await api('#wifi', 'status');
      if (mounted) setState(() => supported = data['supported'] == true);
    } catch (_) {
      if (mounted) setState(() => supported = false);
    }
  }

  @override
  void dispose() {
    poll?.cancel();
    network.dispose();
    password.dispose();
    super.dispose();
  }

  String? get blocked {
    if (store.sim)
      return 'Mode simulasi · sambungkan ke server mode ESP32 untuk mengatur Wi-Fi.';
    if (!store.operator)
      return 'Pengaturan Wi-Fi hanya tersedia untuk operator.';
    if (store.incident != null)
      return 'Pengaturan terkunci selama insiden aktif.';
    if (!supported)
      return 'Gunakan Chrome atau Edge di laptop dengan HTTPS dan dukungan Web Serial.';
    return null;
  }

  Future<void> save() async {
    if (busy || !verified || blocked != null) return;
    setState(() {
      busy = true;
      saved = false;
      result = null;
    });
    try {
      final pending = api('#wifi', 'save', {
        'ssid': network.text,
        'password': password.text,
      });
      password.clear();
      final response = await pending;
      if (!mounted) return;
      saved = response['saved'] == true;
      verified = false;
      result = response['broker'] == true
          ? 'Wi-Fi tersambung dan tersimpan. Tunggu data baru dari ESP32 sebelum melepas USB.'
          : 'Wi-Fi tersimpan, tetapi koneksi server belum terverifikasi.';
    } catch (e) {
      result = e.toString();
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => col([
    action(
      'Perangkat',
      busy ? null : () => go('/perangkat'),
      icon: Icons.arrow_back,
    ),
    title('USB dan Wi-Fi'),
    gap,
    box(
      col([
        flow([
          const Icon(Icons.usb, color: mint),
          txt('Data lewat USB', weight: FontWeight.w700),
        ]),
        small,
        note(
          'Untuk tempat tanpa Wi-Fi. Colok ESP32 ke laptop ini, tutup Serial Monitor, lalu biarkan tab ini terbuka. Laptop tetap butuh internet. Membuka port bisa memulai ulang ESP32, lalu sensor gas pemanasan 60 detik.',
        ),
        gap,
        if (usbBlocked != null)
          txt(usbBlocked!, color: warn)
        else ...[
          txt(
            usb['mode'] == 'usb'
                ? 'Tersambung · data lewat USB'
                : usb['mode'] == 'wifi'
                ? 'Tersambung · data sudah lewat Wi-Fi'
                : 'Belum tersambung',
            color: usb['active'] == true ? mint : muted,
          ),
          if ((usb['note'] ?? '') != '') txt(usb['note'], color: warn),
          gap,
          FilledButton(
            onPressed: linking || busy
                ? null
                : () => link(usb['active'] == true ? 'stop' : 'start'),
            child: Text(
              linking
                  ? 'Menunggu ESP32…'
                  : usb['active'] == true
                  ? 'Putuskan USB'
                  : 'Pilih port dan sambungkan',
            ),
          ),
        ],
      ]),
    ),
    gap,
    box(
      col([
        flow([
          const Icon(Icons.wifi, color: mint),
          txt('Atur Wi-Fi lewat USB', weight: FontWeight.w700),
        ]),
        small,
        note(
          '1. Upload firmware terbaru. Sambungkan kabel USB data dan tutup Serial Monitor.',
        ),
        small,
        note(
          '2. Gunakan Wi-Fi atau hotspot 2,4 GHz dengan internet tanpa halaman masuk. Pilih port board di laptop.',
        ),
        small,
        note(
          '3. Pastikan data ESP32 terus diperbarui. Pindahkan daya ke adaptor, lalu cek koneksi dan waktu sampel sekali lagi.',
        ),
        gap,
        note(
          'Wi-Fi tersimpan di alat. Server harus tetap online saat laptop dimatikan. HP cukup membuka dashboard melalui internet.',
        ),
      ]),
    ),
    gap,
    box(
      col([
        txt(
          '$source · ${store.linkLabel}',
          color: store.stale ? warn : mint,
          weight: FontWeight.w700,
        ),
        note(store.ageLabel),
        gap,
        if (blocked != null)
          txt(blocked!, color: warn)
        else ...[
          note(
            'Sandi dikirim langsung ke board lewat USB. Membuka port bisa memulai ulang ESP32.',
          ),
          gap,
          TextField(
            controller: network,
            enabled: !busy,
            autocorrect: false,
            enableSuggestions: false,
            decoration: const InputDecoration(labelText: 'Nama Wi-Fi (SSID)'),
          ),
          gap,
          TextField(
            controller: password,
            enabled: !busy,
            obscureText: true,
            autocorrect: false,
            enableSuggestions: false,
            decoration: const InputDecoration(labelText: 'Kata sandi Wi-Fi'),
          ),
          small,
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text(
              'Saya sudah memeriksa board dan meja uji tanpa gas atau beban.',
            ),
            value: verified,
            onChanged: busy
                ? null
                : (v) => setState(() => verified = v == true),
          ),
          FilledButton(
            onPressed: busy || !verified ? null : save,
            child: const Text('Pilih port USB dan sambungkan'),
          ),
          if (busy) ...[
            gap,
            const LinearProgressIndicator(),
            small,
            note('Menunggu jawaban dari ESP32. Biarkan kabel terpasang.'),
          ],
        ],
        if (result != null) ...[
          gap,
          Semantics(
            liveRegion: true,
            child: txt(result!, color: saved ? mint : warn),
          ),
        ],
      ]),
    ),
  ]);
}

const valveRules = {
  'off': 'Nonaktif',
  'gas': 'Gas saja',
  'flame': 'Api saja',
  'either': 'Gas atau api',
};
const toneNames = ['Satu nada', 'Dua nada', 'Nada bertingkat'];

class AlarmSettings extends StatefulWidget {
  const AlarmSettings({super.key});
  @override
  State<AlarmSettings> createState() => _AlarmSettings();
}

class _AlarmSettings extends State<AlarmSettings> {
  int profile = 0;
  bool busy = true, sound = false;
  String? feedback;
  @override
  void initState() {
    super.initState();
    run(() async {
      final prefs = await api('#tone', 'status');
      sound = prefs['sound'] == true;
      profile = (prefs['profile'] as int?) ?? 0;
    });
  }

  Future<void> run(Future<void> Function() task) async {
    setState(() {
      busy = true;
      feedback = null;
    });
    try {
      await task();
    } catch (e) {
      feedback = e.toString();
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> chooseProfile(int value) => run(() async {
    final response = await api('#tone', 'choose', {'profile': value});
    profile = value;
    if (response['temporary'] == true)
      feedback = 'Pilihan berlaku selama sesi ini.';
  });
  @override
  Widget build(BuildContext context) {
    final audio = box(
      col([
        flow([
          const Icon(Icons.graphic_eq_rounded, color: mint),
          title('Suara alarm'),
        ]),
        small,
        note(
          'Buzzer adalah komponen yang berbunyi di alat. Dengarkan contoh pola nadanya di browser.',
        ),
        gap,
        flow([
          for (int i = 0; i < toneNames.length; i++)
            ChoiceChip(
              label: txt(
                toneNames[i],
                size: 13,
                color: profile == i ? bg : white,
              ),
              selected: profile == i,
              showCheckmark: false,
              onSelected: busy ? null : (_) => chooseProfile(i),
            ),
        ]),
        small,
        action(
          'Dengarkan contoh',
          busy
              ? null
              : () => run(() async {
                  await api('#tone', 'preview', {'profile': profile});
                }),
          icon: Icons.play_circle_outline,
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Suara di tab ini'),
          subtitle: const Text(
            'Berbunyi saat ada alarm baru atau pemicu tambahan. Aktifkan lagi setelah memuat ulang.',
          ),
          value: sound,
          onChanged: busy
              ? null
              : (value) => run(() async {
                  final result = await api(
                    '#push',
                    value ? 'soundOn' : 'soundOff',
                  );
                  sound = result['sound'] == true;
                }),
        ),
        note(
          store.sim ? 'Mode simulasi hanya memutar suara di browser.' : 'Pilihan ini hanya untuk suara browser. Buzzer ESP32 mengikuti firmware dan konfigurasi fisik perangkat.',
        ),
        if (busy) const LinearProgressIndicator(),
        if (feedback != null)
          Semantics(liveRegion: true, child: txt(feedback!, color: blue)),
      ]),
    );
    final valve = box(
      col([
        flow([
          const Icon(Icons.settings_input_component_rounded, color: blue),
          title(store.sim ? 'Katup simulasi' : 'Katup gas'),
        ]),
        small,
        note(
          'Relay adalah sakelar listrik. Katup solenoid adalah komponen yang membuka atau menutup aliran gas.',
        ),
        gap,
        badge('Posisi katup tidak terukur', Icons.info_outline, warn),
        gap,
        note(
          store.sim ? 'Skenario uji hanya menggunakan data virtual.' : 'Relay dilaporkan oleh firmware; posisi katup fisik tidak diukur. Kontrol katup dan pengujian relay tidak diaktifkan pada detektor meja.',
        ),
      ]),
    );
    return col([
      action('Perangkat', () => go('/perangkat'), icon: Icons.arrow_back),
      title('Alarm dan katup'),
      gap,
      if (MediaQuery.sizeOf(context).width >= 1024 && !tiny(context))
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(child: audio),
            const SizedBox(width: 16),
            Expanded(child: valve),
          ],
        )
      else ...[
        audio,
        gap,
        valve,
      ],
    ]);
  }
}
