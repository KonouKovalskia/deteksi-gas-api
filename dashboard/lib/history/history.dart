part of '../main.dart';

String eventTime(String value) {
  final date = DateTime.parse(value).toUtc().add(const Duration(hours: 7));
  final now = store.now.toUtc().add(const Duration(hours: 7));
  final days = DateTime.utc(
    now.year,
    now.month,
    now.day,
  ).difference(DateTime.utc(date.year, date.month, date.day)).inDays;
  const month = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'Mei',
    'Jun',
    'Jul',
    'Agu',
    'Sep',
    'Okt',
    'Nov',
    'Des',
  ];
  final day = days == 0
      ? 'Hari ini'
      : days == 1
      ? 'Kemarin'
      : '${date.day} ${month[date.month - 1]} ${date.year}';
  return '$day · ${clock(value)} WIB';
}

Widget eventTile(Json e, {bool open = true, bool last = true}) {
  final alarm = e['kind'] == 'Alarm';
  final channel = e['channel'];
  final type = e['type'];
  final actionName = e['action'] ?? e['typeRequested'];
  final detail = e['alarm'] != null ? causes(e['alarm']['causes']) : null;
  final color = switch (type) {
    'RECOVERED_LOCAL' || 'SENSOR_READY' || 'ONLINE' || 'APPLIED' => mint,
    'ALARM_STARTED' || 'ALARM_CAUSE_ADDED' || 'SENSOR_FAULT' => coral,
    'OFFLINE' || 'BLOCKED' || 'TIMED_OUT' || 'REJECTED' => warn,
    _ => blue,
  };
  final icon = switch (type) {
    'ONLINE' => Icons.wifi_rounded,
    'OFFLINE' => Icons.wifi_off_rounded,
    'BOOT' => Icons.power_settings_new_rounded,
    'ACK' => Icons.done_all,
    'RECOVERED_LOCAL' => Icons.check_circle_outline,
    _ =>
      alarm
          ? Icons.notifications_active_outlined
          : channel == 'gas'
          ? Icons.air_rounded
          : channel == 'flame'
          ? Icons.local_fire_department_rounded
          : Icons.tune_rounded,
  };
  final headline = switch (type) {
    'SIM_VALVE_RULE' => 'Katup simulasi · ${valveRules[e['rule']]}',
    'SENSOR_READY' => 'Sensor ${label(channel).toLowerCase()} siap',
    'ALARM_STARTED' =>
      detail == 'Gas'
          ? 'Indikasi kebocoran gas terdeteksi'
          : '${detail ?? 'Bahaya'} terdeteksi',
    'RECOVERED_LOCAL' => 'Alarm selesai diperiksa',
    _ => [
      if (actionName != null) label(actionName),
      label(type),
      if (detail != null) detail,
      if (channel != null) label(channel),
    ].join(' · '),
  };
  return InkWell(
    borderRadius: BorderRadius.circular(16),
    onTap: open
        ? () => go(
            alarm
                ? '/riwayat/${e['ref']}'
                : '/riwayat/${e['eventId']}?jenis=kejadian',
          )
        : null,
    child: IntrinsicHeight(
      child: Row(
        children: [
          Column(
            children: [
              const SizedBox(height: 12),
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: color.withAlpha(23),
                  border: Border.all(color: color.withAlpha(50)),
                ),
                child: Icon(icon, size: 19, color: color),
              ),
              if (!last)
                Expanded(
                  child: Container(
                    width: 1,
                    color: line,
                    margin: const EdgeInsets.only(top: 5),
                  ),
                ),
            ],
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: col([
                txt(headline, weight: FontWeight.w600),
                const SizedBox(height: 4),
                txt(
                  '${eventTime(e['receivedAt'])}${e['late'] == true ? ' · Terlambat' : ''}',
                  size: 12,
                  color: muted,
                ),
              ]),
            ),
          ),
          if (open)
            const Icon(Icons.chevron_right_rounded, color: muted, size: 20),
        ],
      ),
    ),
  );
}

class History extends StatefulWidget {
  const History({super.key});
  @override
  State<History> createState() => _History();
}

class _History extends State<History> {
  String kind = 'Semua', day = '', error = '';
  String? cursor;
  List<Json> events = [];
  int rev = -1, n = 0;
  bool loading = false, failedMore = false;
  @override
  void initState() {
    super.initState();
    load();
  }

  // A live revision marks the list dirty without moving the reader. On explicit
  // refresh fetch only the new prefix, even if it spans several cursors.
  Future<void> load({bool more = false, bool reset = false}) async {
    final serial = ++n, target = store.revision;
    setState(() {
      loading = true;
      error = '';
      if (reset) {
        events = [];
        cursor = null;
      }
    });
    String? next = more ? cursor : null;
    final firstId = more || events.isEmpty ? null : events.first['eventId'];
    final batch = <Json>[];
    try {
      do {
        final query = Uri(
          queryParameters: {
            if (kind != 'Semua') 'kind': kind,
            if (day.isNotEmpty) 'day': day,
            if (next != null) 'cursor': next,
          },
        ).query;
        final d = await api('${store.device}/events?$query');
        if (!mounted || serial != n) return;
        final rows = (d['items'] as List).cast<Json>();
        final overlap = rows.indexWhere((e) => e['eventId'] == firstId);
        if (overlap >= 0) {
          batch.addAll(rows.take(overlap));
          batch.addAll(events);
          next = cursor;
          break;
        }
        batch.addAll(rows);
        next = d['cursor'];
      } while (firstId != null && next != null);
      if (!more) rev = target;
      events = [if (more) ...events, ...batch];
      cursor = next;
    } catch (e) {
      if (!mounted || serial != n) return;
      failedMore = more;
      error = e.toString();
    } finally {
      if (mounted && serial == n) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => col([
    flow([
      title('Riwayat'),
      action(
        rev != -1 && rev != store.revision ? 'Muat yang baru' : 'Perbarui',
        loading ? null : () => load(),
        icon: Icons.refresh,
      ),
    ]),
    note('$source · waktu WIB'),
    small,
    flow([
      for (final k in ['Semua', 'Alarm', 'Perangkat', 'Kontrol'])
        ChoiceChip(
          label: txt(k, size: 13, color: kind == k ? bg : white),
          selected: kind == k,
          onSelected: (_) {
            if (kind == k) return;
            kind = k;
            load(reset: true);
          },
        ),
      action(day.isEmpty ? 'Tanggal' : day, () async {
        final d = await showDatePicker(
          context: context,
          firstDate: DateTime(2020),
          lastDate: DateTime.now().add(const Duration(days: 1)),
        );
        if (d != null && mounted) {
          day = d.toIso8601String().substring(0, 10);
          load(reset: true);
        }
      }, icon: Icons.calendar_today_outlined),
      if (day != '')
        action('Hapus tanggal', () {
          day = '';
          load(reset: true);
        }),
    ]),
    gap,
    box(
      col([
        if (loading && events.isEmpty) const LinearProgressIndicator(),
        if (error.isNotEmpty && !failedMore)
          action('$error · Coba lagi', () => load()),
        if (!loading && error.isEmpty && events.isEmpty)
          note('Belum ada kejadian tercatat untuk filter ini.'),
        for (final e in events) eventTile(e),
        if (cursor != null)
          action(
            error.isNotEmpty && failedMore
                ? 'Gagal memuat · Coba lagi'
                : 'Muat lebih banyak',
            loading ? null : () => load(more: true),
          ),
      ]),
    ),
  ]);
}

class Detail extends StatefulWidget {
  final String id;
  final bool event;
  const Detail(this.id, {super.key, this.event = false});
  @override
  State<Detail> createState() => _Detail();
}

class _Detail extends State<Detail> {
  int rev = -1;
  bool busy = false;
  late Future<Json> data;
  @override
  void initState() {
    super.initState();
    refresh();
  }

  void refresh() {
    rev = store.revision;
    final id = Uri.encodeComponent(widget.id);
    data = widget.event ? api('/events/$id') : resolveLegacyLink(id);
  }

  Future<Json> resolveLegacyLink(String id) async {
    try {
      return await api('/incidents/$id');
    } on ApiError catch (e) {
      if (e.status != 404) rethrow;
      return api('/events/$id');
    }
  }

  @override
  void didUpdateWidget(Detail old) {
    super.didUpdateWidget(old);
    if (rev != store.revision ||
        old.id != widget.id ||
        old.event != widget.event)
      refresh();
  }

  Future<void> ack() async {
    setState(() => busy = true);
    try {
      await api('/incidents/${widget.id}/ack', 'POST');
      refresh();
    } catch (e) {
      notice(e);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => col([
    action('Riwayat', () => go('/riwayat'), icon: Icons.arrow_back),
    FutureBuilder<Json>(
      future: data,
      builder: (c, s) {
        if (s.hasError)
          return action(
            'Detail gagal dimuat · Coba lagi',
            () => setState(refresh),
          );
        if (!s.hasData) return const LinearProgressIndicator();
        final e = s.data!, isAlarm = e['incidentId'] != null;
        return box(
          col([
            badge(source, Icons.memory, blue),
            gap,
            title(
              isAlarm ? 'Insiden · ${causes(e['causes'])}' : label(e['type']),
            ),
            small,
            note(
              '${e['deviceId']} · ${clock(e['openedAt'] ?? e['receivedAt'], date: true)}',
            ),
            if (e['estimatedTime'] == true)
              note('Perkiraan berdasarkan waktu terima'),
            if (isAlarm) ...[
              gap,
              incidentBadge(e),
              if (e['recoveredAt'] == null && e['historical'] != true) ...[
                small,
                txt(
                  e['causes'].contains('gas')
                      ? 'Jauhi area. Hindari menyalakan atau mematikan sakelar listrik. Dari tempat aman, hubungi layanan darurat, petugas, atau pemasok gas.'
                      : 'Jauhi area dan hubungi layanan darurat dari tempat aman.',
                  color: coral,
                ),
              ],
              gap,
              note('Sinyal sensor saat kejadian (ADC)'),
              txt(
                'Gas ${e['gas']?['rawAdc'] ?? '—'} ADC · Api ${e['flame']?['rawAdc'] ?? '—'} ADC',
              ),
              note(
                'Alarm suara ${label(e['outputs']?['buzzer']).toLowerCase()} · Sakelar relay ${relay(e['outputs']).toLowerCase()} · Posisi katup tidak terukur',
              ),
              if (e['recoveredAt'] != null)
                note('Pulih lokal · ${clock(e['recoveredAt'], date: true)}'),
              if (e['historical'] == true)
                note('Diterima terlambat · data historis'),
              gap,
              if (e['acknowledgedAt'] != null)
                txt(
                  'Dilihat oleh ${e['acknowledgedBy']} · ${clock(e['acknowledgedAt'], date: true)}',
                  color: mint,
                )
              else if (store.operator)
                FilledButton(
                  onPressed: busy || !store.connected ? null : ack,
                  child: const Text('Tandai sudah dilihat'),
                )
              else
                note('Hanya operator yang bisa menandai kejadian.'),
              small,
              note(
                'Menandai kejadian hanya memperbarui riwayat. Alarm di alat tetap berbunyi selama masih aktif.',
              ),
            ],
            if (e['reason'] != null) txt(e['reason']),
            gap,
            title('Jejak perubahan'),
            if (e['timeline'].isEmpty) eventTile(e, open: false),
            for (final item in e['timeline']) eventTile(item, open: false),
          ]),
        );
      },
    ),
  ]);
}
