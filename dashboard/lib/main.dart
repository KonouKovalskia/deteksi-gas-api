import 'dart:async';
import 'dart:convert';

import 'data/unsupported.dart' if (dart.library.js_interop) 'data/browser.dart';

import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import 'data/status.dart';
part 'app/shell.dart';
part 'monitoring/monitor.dart';
part 'monitoring/visual.dart';
part 'history/history.dart';
part 'device/device.dart';

const mint = Color(0xff70ebcc),
    blue = Color(0xffa8d2ff),
    warn = Color(0xffffb675),
    coral = Color(0xffff8e85),
    bg = Color(0xff09131e),
    panel = Color(0xff132332),
    line = Color(0xff314557),
    muted = Color(0xffb1c3d2),
    white = Color(0xfff3f6f5);
const mono = 'IBM Plex Mono', condensed = 'Barlow Condensed';
final messenger = GlobalKey<ScaffoldMessengerState>();
void notice(Object message) {
  messenger.currentState
    ?..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message.toString())));
}

class ApiError implements Exception {
  final String message;
  final int? status;
  const ApiError(this.message, this.status);
  @override
  String toString() => message;
}

Future<Json> api(String path, [String method = 'GET', Json? body]) async {
  final json = await request(path, method, jsonEncode(body ?? {}));
  final result = jsonDecode(json) as Json;
  if (result['error'] != null) {
    throw ApiError(result['error'].toString(), result['status']);
  }
  return result;
}

final store = Dashboard();

class Dashboard extends ChangeNotifier {
  Json user = {}, data = {};
  bool connected = false, reduce = readMotion(), loaded = false;
  int revision = 0, streamId = 0;
  Timer? timer;
  DateTime? server;
  final elapsed = Stopwatch();
  DateTime get now => server?.add(elapsed.elapsed) ?? DateTime.now().toUtc();
  Json? get t => data['telemetry'];
  Json? get incident => data['incident'];
  int get age => ageMs(t, now);
  bool get operator => user['role'] == 'operator';
  bool get sim => user['source'] == 'Simulasi';
  bool get online => data['online'] == true && age < 15000;
  bool get stale => !connected || !online || age >= 6000;
  String get linkLabel => !connected
      ? 'Menyambung…'
      : t == null
      ? 'Menunggu data'
      : !online
      ? 'Terputus'
      : stale
      ? 'Data lama'
      : 'Terhubung';
  bool get still => reduce || incident != null || reduceMotion();
  String get device => '/devices/${user['deviceId']}';
  String get ageLabel => t == null
      ? 'Belum ada data'
      : '${age ~/ 1000} dtk lalu · ${clock(t!['receivedAt'])} WIB';
  Future<void> init() async {
    try {
      session(await api('/session'));
    } catch (e) {
      notice(e);
      loaded = true;
      notifyListeners();
    }
  }

  Future<void> retry() async {
    try {
      final next = await api('/session');
      if (next['name'] != user['name']) {
        session(next);
        return;
      }
      user = next;
      startStream();
    } catch (e) {
      notice(e);
    }
  }

  void session(Json u) {
    user = u;
    data = {};
    connected = false;
    loaded = true;
    startStream();
  }

  void startStream() {
    timer?.cancel();
    closeStream();
    streamId++;
    if (user['name'] != null) {
      final id = streamId;
      listen((name, payload) {
        if (id != streamId) return;
        if (name == 'logout') {
          unawaited(init());
          return;
        }
        connected = name != 'offline';
        if (connected) {
          final previous = (data['recent'] as List?)?.firstOrNull?['eventId'];
          data = jsonDecode(payload);
          server = DateTime.parse(data['serverTime']);
          elapsed
            ..reset()
            ..start();
          if (name != 'device.state' ||
              previous != (data['recent'] as List?)?.firstOrNull?['eventId'])
            revision++;
        }
        notifyListeners();
      });
      timer = Timer.periodic(
        const Duration(seconds: 1),
        (_) => notifyListeners(),
      );
    }
    notifyListeners();
  }

  void toggle() {
    reduce = !reduce;
    if (!saveMotion(reduce)) {
      notice('Penyimpanan browser dibatasi. Pilihan berlaku selama sesi ini.');
    }
    notifyListeners();
  }

  Future<void> logout() async {
    try {
      await api('/session', 'DELETE');
      session({});
      await init();
    } catch (e) {
      notice(e);
    }
  }
}

late final GoRouter router;
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  usePathUrlStrategy();
  final auth = ValueNotifier<bool?>(null);
  store.addListener(() {
    auth.value = store.loaded ? store.user['name'] != null : null;
  });
  router = GoRouter(
    refreshListenable: auth,
    redirect: (context, state) {
      final uri = state.uri;
      if (auth.value == null) return null;
      if (auth.value == false && uri.path != '/masuk')
        return Uri(
          path: '/masuk',
          queryParameters: {'next': uri.toString()},
        ).toString();
      if (auth.value == true && uri.path == '/masuk') {
        final next = uri.queryParameters['next'] ?? '/';
        return RegExp(
              r'^/(riwayat(/[\w-]+(\?jenis=kejadian)?)?|perangkat(\?tab=(notifikasi|wifi|alarm))?)?$',
            ).hasMatch(next)
            ? next
            : '/';
      }
      return null;
    },
    routes: [
      for (final path in [
        '/',
        '/masuk',
        '/perangkat',
        '/riwayat',
        '/riwayat/:id',
      ])
        GoRoute(
          path: path,
          pageBuilder: (context, state) =>
              NoTransitionPage(key: state.pageKey, child: Shell(state.uri)),
        ),
    ],
  );
  runApp(
    MaterialApp.router(
      debugShowCheckedModeBanner: false,
      scaffoldMessengerKey: messenger,
      routerConfig: router,
      title: 'LPG Guard',
      locale: const Locale('id'),
      supportedLocales: const [Locale('id')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      theme: ThemeData(
        useMaterial3: true,
        visualDensity: VisualDensity.standard,
        materialTapTargetSize: MaterialTapTargetSize.padded,
        brightness: Brightness.dark,
        fontFamily: 'Inter',
        scaffoldBackgroundColor: bg,
        focusColor: blue.withAlpha(85),
        chipTheme: ChipThemeData(
          backgroundColor: const Color(0xff1b3041),
          selectedColor: mint,
          side: const BorderSide(color: line),
          shape: const StadiumBorder(),
          labelStyle: WidgetStateTextStyle.resolveWith(
            (state) => TextStyle(
              color: state.contains(WidgetState.selected) ? bg : white,
              fontSize: 13,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
        colorScheme: const ColorScheme.dark(
          primary: mint,
          onPrimary: bg,
          surface: panel,
          onSurface: white,
          error: coral,
        ),
        filledButtonTheme: FilledButtonThemeData(
          style: FilledButton.styleFrom(minimumSize: const Size(48, 48)),
        ),
        textButtonTheme: TextButtonThemeData(
          style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
        ),
        inputDecorationTheme: const InputDecorationTheme(
          fillColor: Color(0xff0a1826),
          border: OutlineInputBorder(
            borderRadius: BorderRadius.all(Radius.circular(14)),
          ),
          enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.all(Radius.circular(14)),
            borderSide: BorderSide(color: line),
          ),
          filled: true,
        ),
      ),
      builder: (context, child) => ListenableBuilder(
        listenable: store,
        builder: (context, _) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            disableAnimations:
                store.still || MediaQuery.disableAnimationsOf(context),
          ),
          child: Column(
            children: [
              if (store.incident != null)
                SafeArea(bottom: false, child: Critical(store.incident!)),
              // A route's BlockSemantics must not hide the global alarm.
              Expanded(
                child: Semantics(
                  container: true,
                  explicitChildNodes: true,
                  child: child!,
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
  await store.init();
}
