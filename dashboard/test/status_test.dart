import 'package:flutter_test/flutter_test.dart';
import 'package:lpg_guard/data/status.dart';

void main() {
  valveTests();
  test('Status pulih dan historis terpisah dari ACK serta usia data', () {
    expect(
      incidentState({'acknowledgedAt': '2026-12-12T00:00:00Z'}, stale: false),
      'Aktif',
    );
    expect(incidentState({}, stale: true), 'Aktif saat data terakhir');
    expect(
      incidentState({'recoveredAt': '2026-12-12T01:00:00Z'}, stale: true),
      'Pulih',
    );
    expect(incidentState({'historical': true}, stale: false), 'Historis');
  });
  test('Semua izin browser memiliki padanan bahasa Indonesia', () {
    expect(
      ['default', 'granted', 'denied', 'unsupported'].map(permissionLabel),
      ['Belum diminta', 'Diizinkan', 'Ditolak', 'Tidak didukung'],
    );
  });
  test('Alarm terkunci tetap muncul saat offline', () {
    expect(
      status(null, {'activeTriggers': []}, false, 16000),
      'Alarm masih terkunci',
    );
  });
  test('Batas umur data 6 dan 15 detik', () {
    final t = {
      'gas': {'health': 'ready'},
      'flame': {'health': 'ready'},
    };
    expect(status(t, null, true, 5999), 'Tidak ada alarm aktif');
    expect(status(t, null, true, 6000), 'Data tidak terkini');
    expect(status(t, null, true, 15000), 'ESP32 terputus');
  });
  test('Timeout tidak diklaim sukses', () {
    expect(
      commandState({
        'issuedAt': '2026-12-12T00:00:00Z',
        'status': 'PENDING',
      }, DateTime.utc(2026, 12, 12, 0, 0, 7)),
      'Belum terkonfirmasi',
    );
  });
}

void valveTests() {
  test('Status katup mengikuti perintah relay', () {
    expect(valveState({'relayEnergized': true}), 'Terbuka');
    expect(valveState({'relayEnergized': false}), 'Tertutup');
    expect(valveState(null), 'Belum diketahui');
    expect(hasValve(null), false);
    expect(
      hasValve({
        'capabilities': {'valve': true},
      }),
      true,
    );
  });
}
