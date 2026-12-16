part of '../main.dart';

const gap = SizedBox(height: 16), small = SizedBox(height: 8);
Widget txt(
  String value, {
  double size = 14,
  Color color = white,
  String? font,
  FontWeight weight = FontWeight.w500,
}) => Text(
  value,
  style: TextStyle(
    fontSize: size,
    color: color,
    fontFamily: font,
    fontFamilyFallback: const ['Inter'],
    fontWeight: weight,
    height: 1.32,
  ),
);
Widget title(String value) => txt(value, size: 21, weight: FontWeight.w700);
Widget note(String value) => txt(value, color: muted, size: 13);
Widget box(Widget child, {Color color = panel, double pad = 20}) => Container(
  width: double.infinity,
  padding: EdgeInsets.all(pad),
  decoration: BoxDecoration(
    color: color,
    borderRadius: BorderRadius.circular(22),
    border: Border.all(color: white.withAlpha(15)),
  ),
  child: Material(type: MaterialType.transparency, child: child),
);
Widget col(List<Widget> children) => Column(
  crossAxisAlignment: CrossAxisAlignment.start,
  mainAxisSize: MainAxisSize.min,
  children: children,
);
Widget flow(List<Widget> children) => Wrap(
  spacing: 8,
  runSpacing: 6,
  crossAxisAlignment: WrapCrossAlignment.center,
  children: children,
);
Widget badge(String s, IconData icon, [Color color = mint]) => Container(
  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
  decoration: BoxDecoration(
    color: color.withAlpha(22),
    borderRadius: BorderRadius.circular(28),
    border: Border.all(color: color.withAlpha(44)),
  ),
  child: Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Icon(icon, size: 17, color: color),
      const SizedBox(width: 6),
      Flexible(child: txt(s, color: color, size: 13)),
    ],
  ),
);
bool tiny(BuildContext c) =>
    MediaQuery.sizeOf(c).width < 600 ||
    MediaQuery.textScalerOf(c).scale(14) > 21;
Widget action(String s, VoidCallback? on, {IconData? icon}) => TextButton(
  onPressed: on,
  child: flow([if (icon != null) Icon(icon, size: 19), Text(s)]),
);
String get source => store.sim ? 'Simulasi · data uji' : 'ESP32';
void go(String path) => router.go(path);

class Critical extends StatelessWidget {
  final Json incident;
  const Critical(this.incident, {super.key});
  @override
  Widget build(BuildContext context) {
    final i = incident;
    final text =
        '${alarmTitle(i)} · ${store.data['location']} · ${clock(i['openedAt'])} WIB';
    return Material(
      color: const Color(0xff491e22),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * .38,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
          child: Row(
            children: [
              const Icon(Icons.warning_amber_rounded, color: coral),
              const SizedBox(width: 10),
              Expanded(
                child: col([
                  Semantics(
                    liveRegion: true,
                    child: txt(text, color: coral, weight: FontWeight.bold),
                  ),
                  if (store.stale)
                    txt(
                      'Status terakhir · kondisi kini belum terkonfirmasi',
                      color: warn,
                    ),
                  txt(
                    'Jauhi area dan cari bantuan dari tempat aman.',
                    size: 13,
                  ),
                ]),
              ),
              Semantics(
                label: 'Lihat kejadian',
                button: true,
                child: IconButton(
                  onPressed: () {
                    while (router.canPop()) {
                      router.pop();
                    }
                    go('/riwayat/${i['incidentId']}');
                  },
                  icon: const Icon(Icons.arrow_forward_rounded, color: coral),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class Shell extends StatelessWidget {
  final Uri uri;
  const Shell(this.uri, {super.key});
  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: store,
    builder: (context, _) {
      if (!store.loaded)
        return const Scaffold(body: Center(child: CircularProgressIndicator()));
      if (store.user['name'] == null || uri.path == '/masuk')
        return const Login();
      final phone = tiny(context);
      final widePhone =
          phone &&
          MediaQuery.sizeOf(context).width >= 546 &&
          MediaQuery.sizeOf(context).height < 450 &&
          MediaQuery.textScalerOf(context).scale(14) <= 14;
      final index = uri.path.startsWith('/riwayat')
          ? 1
          : uri.path == '/perangkat'
          ? 2
          : 0;
      final alerts = (store.data['alerts'] as List?) ?? [];
      final Widget page = switch (index) {
        1 =>
          uri.pathSegments.length == 2
              ? Detail(
                  uri.pathSegments.last,
                  event: uri.queryParameters['jenis'] == 'kejadian',
                )
              : History(),
        2 =>
          uri.queryParameters['tab'] == 'notifikasi'
              ? const PushSettings()
              : uri.queryParameters['tab'] == 'wifi'
              ? const WifiSettings()
              : uri.queryParameters['tab'] == 'alarm'
              ? const AlarmSettings()
              : Device(),
        _ => Monitor(),
      };
      return Scaffold(
        bottomNavigationBar: phone ? SafeArea(child: Nav(index, false)) : null,
        body: SafeArea(
          child: Row(
            children: [
              if (!phone) Nav(index, true),
              Expanded(
                child: Container(
                  decoration: const BoxDecoration(
                    gradient: RadialGradient(
                      center: Alignment(.45, -1),
                      radius: 1.25,
                      colors: [Color(0xff163d4d), bg],
                    ),
                  ),
                  child: Align(
                    alignment: Alignment.topCenter,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 1336),
                      // A route is a single scrolling document. Its page state
                      // must survive a fast fling beyond the current extent.
                      child: SingleChildScrollView(
                        key: PageStorageKey(uri.toString()),
                        padding: phone
                            ? const EdgeInsets.fromLTRB(12, 4, 12, 18)
                            : const EdgeInsets.fromLTRB(26, 14, 26, 26),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            col([
                              Row(
                                children: [
                                  if (phone &&
                                      !widePhone &&
                                      MediaQuery.sizeOf(context).width >=
                                          355) ...[
                                    const GuardMark(29),
                                    const SizedBox(width: 7),
                                  ],
                                  Expanded(
                                    child: txt(
                                      'LPG Guard',
                                      size: phone ? 23 : 29,
                                      font: phone ? condensed : 'Inter',
                                      weight: FontWeight.w800,
                                    ),
                                  ),
                                  if (widePhone && store.data.isNotEmpty)
                                    SizedBox(
                                      width: 258,
                                      child: _connection(context, phone),
                                    ),
                                  if (!phone)
                                    badge(source, Icons.science_outlined, blue)
                                  else if (MediaQuery.textScalerOf(context)
                                          .scale(14) <=
                                      16)
                                    _sourceTag(),
                                  IconButton(
                                    tooltip: 'Pemberitahuan',
                                    onPressed: () => openAlerts(context, phone),
                                    icon: Badge(
                                      isLabelVisible: alerts.isNotEmpty,
                                      label: Text('${alerts.length}'),
                                      child: const Icon(
                                        Icons.notifications_none_rounded,
                                      ),
                                    ),
                                  ),
                                  PopupMenuButton<String>(
                                    tooltip: 'Akun dan tampilan',
                                    icon: const Icon(
                                      Icons.account_circle_outlined,
                                    ),
                                    onSelected: (v) {
                                      if (v == 'exit')
                                        store.logout();
                                      else
                                        store.toggle();
                                    },
                                    itemBuilder: (_) => [
                                      PopupMenuItem(
                                        enabled: false,
                                        child: Text(store.user['name']),
                                      ),
                                      CheckedPopupMenuItem(
                                        value: 'motion',
                                        checked: store.reduce || reduceMotion(),
                                        enabled: !reduceMotion(),
                                        child: Text(
                                          reduceMotion()
                                              ? 'Kurangi gerakan (sistem)'
                                              : 'Kurangi gerakan',
                                        ),
                                      ),
                                      const PopupMenuItem(
                                        value: 'exit',
                                        child: Text('Keluar'),
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                              if (phone &&
                                  MediaQuery.textScalerOf(context).scale(14) >
                                      16)
                                _sourceTag(),
                              if (!store.connected)
                                flow([
                                  badge(
                                    'Dashboard menyambung kembali',
                                    Icons.sync,
                                    warn,
                                  ),
                                  action('Coba lagi', store.retry),
                                ]),
                              if (store.data.isNotEmpty && !widePhone)
                                _connection(context, phone),
                              SizedBox(height: phone ? 4 : 12),
                            ]),
                            if (store.data.isEmpty)
                              const LinearProgressIndicator()
                            else
                              TweenAnimationBuilder<double>(
                                key: ValueKey(uri.toString()),
                                tween: Tween(begin: 0, end: 1),
                                duration: Duration(
                                  milliseconds: store.still ? 0 : 210,
                                ),
                                builder: (_, v, child) => Opacity(
                                  opacity: v,
                                  child: Transform.translate(
                                    offset: Offset(0, (1 - v) * 8),
                                    child: child,
                                  ),
                                ),
                                child: page,
                              ),
                            gap,
                            const Credits(),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      );
    },
  );
}

Widget _sourceTag() => Container(
  padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
  decoration: BoxDecoration(
    color: blue.withAlpha(24),
    borderRadius: BorderRadius.circular(30),
  ),
  child: Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Icon(
        store.sim ? Icons.science_outlined : Icons.sensors,
        size: 15,
        color: blue,
      ),
      const SizedBox(width: 4),
      txt(
        store.sim ? 'Simulasi' : 'ESP32',
        size: 12,
        color: blue,
        weight: FontWeight.w600,
      ),
    ],
  ),
);

Widget _connection(BuildContext context, bool phone) {
  final color = store.stale ? warn : mint;
  final location = store.data['location'] as String;
  final link = TextButton.icon(
    onPressed: () => go('/perangkat'),
    style: TextButton.styleFrom(
      foregroundColor: color,
      minimumSize: const Size(48, 48),
      padding: EdgeInsets.symmetric(horizontal: phone ? 4 : 12),
    ),
    icon: store.stale ? const Icon(Icons.wifi_off, size: 17) : const LiveDot(),
    label: txt(
      store.linkLabel,
      size: phone ? 12 : 14,
      color: color,
      weight: FontWeight.w600,
    ),
  );
  if (phone && MediaQuery.textScalerOf(context).scale(14) <= 16) {
    return Row(
      children: [
        Expanded(
          child: col([
            txt(location, size: 13),
            txt(store.ageLabel, size: 12, color: muted),
          ]),
        ),
        link,
      ],
    );
  }
  return flow([
    badge(location, Icons.home_outlined, white),
    link,
    note(store.ageLabel),
  ]);
}

class Nav extends StatelessWidget {
  final int index;
  final bool rail;
  const Nav(this.index, this.rail, {super.key});
  @override
  Widget build(BuildContext context) {
    final items = [
      for (int i = 0; i < 3; i++)
        Semantics(
          selected: index == i,
          button: true,
          child: InkWell(
            borderRadius: BorderRadius.circular(25),
            onTap: () => go(['/', '/riwayat', '/perangkat'][i]),
            child: Padding(
              padding: EdgeInsets.symmetric(vertical: rail ? 6 : 5),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TweenAnimationBuilder<double>(
                    tween: Tween(end: i == index ? 1 : 0),
                    duration: Duration(milliseconds: store.still ? 0 : 245),
                    builder: (_, v, child) => Container(
                      width: 54 + 12 * math.sin(v * math.pi),
                      height: rail ? 48 : 34,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(30),
                        border: Border.all(
                          color: white.withAlpha((125 * v).round()),
                        ),
                        boxShadow: [
                          if (v > 0 && !store.still)
                            BoxShadow(
                              color: mint.withAlpha((32 * v).round()),
                              blurRadius: 14,
                            ),
                        ],
                        gradient: LinearGradient(
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                          colors: [
                            Color.lerp(Colors.transparent, mint, v)!,
                            Color.lerp(
                              Colors.transparent,
                              const Color(0xff6bc9c4),
                              v,
                            )!,
                          ],
                        ),
                      ),
                      child: Icon(
                        [
                          Icons.dashboard_outlined,
                          Icons.history,
                          Icons.memory,
                        ][i],
                        color: Color.lerp(muted, bg, v),
                      ),
                    ),
                  ),
                  Text(
                    ['Monitor', 'Riwayat', 'Perangkat'][i],
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 12,
                      color: index == i ? mint : muted,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
    ];
    return Padding(
      padding: rail
          ? const EdgeInsets.fromLTRB(10, 12, 0, 12)
          : const EdgeInsets.fromLTRB(12, 2, 12, 8),
      child: Frost(
        radius: rail ? 36 : 34,
        child: Material(
          color: Colors.transparent,
          child: rail
              ? SizedBox(
                  width: 84,
                  child: ListView(
                    children: [
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 26),
                        child: Center(child: GuardMark(36)),
                      ),
                      ...items,
                    ],
                  ),
                )
              : Row(children: items.map((i) => Expanded(child: i)).toList()),
        ),
      ),
    );
  }
}

Widget incidentBadge(Json i) {
  final state = incidentState(i, stale: store.stale);
  final (icon, color) = switch (state) {
    'Pulih' => (Icons.check_circle_outline, mint),
    'Historis' => (Icons.history, blue),
    _ => (Icons.warning_amber_rounded, coral),
  };
  return badge('$state · ${causes(i['causes'])}', icon, color);
}

void openAlerts(BuildContext c, bool phone) {
  Widget content(BuildContext ctx) => Material(
    color: panel,
    child: SafeArea(
      child: ListenableBuilder(
        listenable: store,
        builder: (_, child) {
          final alerts = (store.data['alerts'] as List?) ?? [];
          return ListView(
            padding: const EdgeInsets.all(20),
            children: [
              Row(
                children: [
                  Expanded(child: title('Pemberitahuan')),
                  const CloseButton(),
                ],
              ),
              note('Belum dilihat · $source'),
              gap,
              if (alerts.isEmpty)
                const Text('Tidak ada insiden yang belum dilihat'),
              for (final i in alerts)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: incidentBadge(i),
                  subtitle: Text(
                    "${clock(i['openedAt'], date: true)}\n${i['recoveredAt'] != null ? 'Pulih pada ${clock(i['recoveredAt'], date: true)}' : 'Lihat detail'}",
                  ),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () {
                    Navigator.pop(ctx);
                    go('/riwayat/${i['incidentId']}');
                  },
                ),
              gap,
              action('Pengaturan notifikasi', () {
                Navigator.pop(ctx);
                go('/perangkat?tab=notifikasi');
              }),
            ],
          );
        },
      ),
    ),
  );
  if (phone) {
    showModalBottomSheet(
      context: c,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) =>
          FractionallySizedBox(heightFactor: .75, child: content(ctx)),
    );
  } else {
    showDialog(
      context: c,
      builder: (ctx) => Align(
        alignment: Alignment.centerRight,
        child: SizedBox(width: 400, child: content(ctx)),
      ),
    );
  }
}

class Login extends StatefulWidget {
  const Login({super.key});
  @override
  State<Login> createState() => _Login();
}

class _Login extends State<Login> {
  final user = TextEditingController(), pass = TextEditingController();
  bool hide = true, busy = false;
  String error = '';
  @override
  void dispose() {
    user.dispose();
    pass.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (busy) return;
    setState(() {
      busy = true;
      error = '';
    });
    try {
      if (store.user['csrf'] == null) await api('/session');
      store.session(
        await api('/session', 'POST', {
          'name': user.text.trim(),
          'password': pass.text,
        }),
      );
    } catch (e) {
      error = e.toString();
      await store.init();
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: DecoratedBox(
      decoration: const BoxDecoration(
        gradient: RadialGradient(
          center: Alignment(.1, -.45),
          radius: 1.05,
          colors: [Color(0xff193e3d), bg],
        ),
      ),
      child: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 448),
              child: box(
                col([
                  Row(
                    children: [
                      const GuardMark(43),
                      const SizedBox(width: 10),
                      Expanded(
                        child: txt(
                          'LPG Guard',
                          size: 32,
                          font: 'Inter',
                          weight: FontWeight.w800,
                        ),
                      ),
                    ],
                  ),
                  gap,
                  flow([
                    badge(
                      store.user['source'] ?? 'Belum terhubung',
                      Icons.sensors,
                      blue,
                    ),
                    note('Pemantauan gas dan api'),
                  ]),
                  const SizedBox(height: 24),
                  title('Masuk ke dashboard'),
                  gap,
                  TextField(
                    controller: user,
                    decoration: const InputDecoration(
                      labelText: 'Nama pengguna',
                      prefixIcon: Icon(Icons.person_outline),
                    ),
                    textInputAction: TextInputAction.next,
                  ),
                  gap,
                  TextField(
                    controller: pass,
                    obscureText: hide,
                    onSubmitted: (_) => submit(),
                    decoration: InputDecoration(
                      labelText: 'Kata sandi',
                      prefixIcon: const Icon(Icons.lock_outline),
                      suffixIcon: IconButton(
                        tooltip: hide ? 'Tampilkan' : 'Sembunyikan',
                        onPressed: () => setState(() => hide = !hide),
                        icon: Icon(
                          hide
                              ? Icons.visibility_outlined
                              : Icons.visibility_off_outlined,
                        ),
                      ),
                    ),
                  ),
                  gap,
                  if (error.isNotEmpty) txt(error, color: coral),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton(
                      onPressed: busy ? null : submit,
                      child: Text(busy ? 'Sedang masuk…' : 'Masuk'),
                    ),
                  ),
                  if (store.user['demo'] == true) ...[
                    gap,
                    note(
                      'Demo lokal · operator / operator-demo\npemantau / pemantau-demo',
                    ),
                  ],
                  gap,
                  const Credits(),
                ]),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
