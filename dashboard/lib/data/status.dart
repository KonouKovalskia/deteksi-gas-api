typedef Json = Map<String, dynamic>;

String incidentState(Json incident, {required bool stale}) {
  if (incident['historical'] == true) return 'Historis';
  if (incident['recoveredAt'] != null) return 'Pulih';
  return stale ? 'Aktif saat data terakhir' : 'Aktif';
}

String permissionLabel(dynamic permission) => switch (permission) {
  'default' => 'Belum diminta',
  'granted' => 'Diizinkan',
  'denied' => 'Ditolak',
  'unsupported' => 'Tidak didukung',
  _ => '—',
};

String clock(dynamic value, {bool date = false}) {
  final d = DateTime.tryParse(value?.toString() ?? '')
      ?.toUtc()
      .add(const Duration(hours: 7));
  if (d == null) return '—';
  final s = d.toIso8601String();
  return date
      ? '${s.substring(0, 10)} · ${s.substring(11, 19)} WIB'
      : s.substring(11, 19);
}

String causes(List a) => a.length == 2
    ? 'Gas dan api'
    : a.contains('gas')
    ? 'Gas'
    : 'Api';
String alarmTitle(Json i) => (i['activeTriggers'] as List).isEmpty
    ? 'Alarm masih terkunci'
    : i['activeTriggers'].length == 2
    ? 'Gas dan api terdeteksi'
    : i['activeTriggers'].contains('gas')
    ? 'Indikasi gas terdeteksi'
    : 'Api terdeteksi';
int ageMs(Json? t, DateTime now) => t == null
    ? 999999
    : now
          .difference(DateTime.parse(t['receivedAt']))
          .inMilliseconds
          .clamp(0, 999999999)
          .toInt();
String status(Json? t, Json? i, bool online, int age) {
  if (i != null) return alarmTitle(i);
  if (t == null) return 'Pembacaan belum bisa diverifikasi';
  if (!online || age >= 15000) return 'ESP32 terputus';
  if (age >= 6000) return 'Data tidak terkini';
  if (t['storageFault'] == true ||
      [
        'gas',
        'flame',
      ].any((k) => ['fault', 'unknown'].contains(t[k]['health'])))
    return 'Pembacaan belum bisa diverifikasi';
  if (t['gas']['health'] == 'warming') return 'Sensor gas sedang pemanasan';
  if (t['flame']['health'] == 'warming') return 'Sensor api sedang pemanasan';
  return 'Tidak ada alarm aktif';
}

const labels = {
  'ALARM_STARTED': 'Alarm terdeteksi',
  'ALARM_CAUSE_ADDED': 'Pemicu bertambah',
  'TRIGGER_CHANGED': 'Pemicu berubah',
  'SIGNAL_CLEARED': 'Pemicu reda',
  'RECOVERED_LOCAL': 'Alarm selesai',
  'ACK': 'Sudah dilihat',
  'ONLINE': 'Perangkat terhubung',
  'OFFLINE': 'Perangkat terputus',
  'BOOT': 'Perangkat menyala',
  'PENDING': 'Diterima backend',
  'TIMED_OUT': 'Belum terkonfirmasi',
  'APPLIED': 'Diterapkan',
  'REJECTED': 'Ditolak',
  'BLOCKED': 'Diblokir',
  'SENSOR_READY': 'Sensor siap',
  'SENSOR_WARMING': 'Pemanasan sensor',
  'SENSOR_FAULT': 'Gangguan sensor',
  'SENSOR_UNKNOWN': 'Sensor belum diketahui',
  'BUZZER_TEST': 'Uji buzzer',
  'RELAY_TEST': 'Uji relay',
  'OUTPUT_STOP': 'Hentikan keluaran uji',
  'VALVE_CLOSE': 'Tutup katup',
  'ALARM_RESET': 'Reset alarm dan buka katup',
  'gas': 'Gas',
  'flame': 'Api',
  'alarm': 'Alarm',
  'test': 'Uji',
  'off': 'Nonaktif',
  'unknown': 'Belum diketahui',
  'ready': 'Siap',
  'warming': 'Pemanasan',
  'fault': 'Gangguan',
};
bool hasValve(Json? t) => t?['capabilities']?['valve'] == true;
String valveState(dynamic o) => o?['relayEnergized'] == null
    ? 'Belum diketahui'
    : o['relayEnergized']
    ? 'Terbuka'
    : 'Tertutup';
String label(dynamic v) => labels[v] ?? v?.toString() ?? '—';
String commandState(Json c, DateTime now) =>
    c['status'] == 'PENDING' &&
        now.difference(DateTime.parse(c['issuedAt'])).inSeconds >= 7
    ? 'Belum terkonfirmasi'
    : label(c['status']);
