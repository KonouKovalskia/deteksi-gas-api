// Widget layout tests run with flutter test. Chrome exercises the release separately.

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lpg_guard/main.dart' as app;

void main() {
  for (final page in [
    '/',
    '/perangkat',
    '/riwayat',
    '/perangkat?tab=notifikasi',
    '/perangkat?tab=wifi',
  ]) {
    testWidgets('Teks 200% dan tinggi pendek · $page', (tester) async {
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      app.store
        ..loaded = true
        ..reduce = true
        ..connected = true
        ..user = {
          'name': 'operator',
          'role': 'operator',
          'source': 'Simulasi',
          'deviceId': 'sim-01',
        }
        ..data = {
          'location': 'Meja praktikum',
          'deviceId': 'sim-01',
          'online': false,
          'recent': [],
          'controls': {},
        };
      await tester.pumpWidget(
        MaterialApp(
          home: MediaQuery(
            data: const MediaQueryData(
              size: Size(320, 568),
              textScaler: TextScaler.linear(2),
            ),
            child: app.Shell(Uri.parse(page)),
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 300));
      await tester.drag(
        find.byType(SingleChildScrollView).first,
        const Offset(0, -450),
      );
      await tester.pump(const Duration(milliseconds: 500));
      expect(find.text('Monitor'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
  for (final w in [320, 390, 768, 1024, 1440]) {
    testWidgets('Navigasi dan alarm pada lebar $w', (tester) async {
      tester.view.physicalSize = Size(w.toDouble(), 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      app.store.reduce = true;
      app.store.data = {'location': 'Meja uji'};
      final alert = {
        'activeTriggers': ['gas', 'flame'],
        'openedAt': '2026-12-12T08:00:00Z',
      };
      await tester.pumpWidget(
        MaterialApp(
          home: MediaQuery(
            data: MediaQueryData(
              size: Size(w.toDouble(), 900),
              textScaler: TextScaler.linear(w == 320 ? 2 : 1),
            ),
            child: Scaffold(
              body: Column(
                children: [
                  app.Critical(alert),
                  if (w >= 600)
                    const Expanded(
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: app.Nav(0, true),
                      ),
                    ),
                ],
              ),
              bottomNavigationBar: w < 600 ? const app.Nav(0, false) : null,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('Gas dan api terdeteksi'), findsOneWidget);
      expect(find.text('Riwayat'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
