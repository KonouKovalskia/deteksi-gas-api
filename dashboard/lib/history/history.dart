part of '../main.dart';

Widget eventTile(Json e, {bool open = true}) {
  final alarm = e['kind'] == 'Alarm', control = e['kind'] == 'Kontrol';
  final detail = e['alarm'] != null
      ? causes(e['alarm']['causes'])
      : label(e['channel'] ?? e['action'] ?? e['name'] ?? e['kind']);
  return ListTile(
    contentPadding: EdgeInsets.zero,
    leading: Icon(
      alarm
          ? Icons.warning_amber_rounded
          : control
          ? Icons.tune
          : Icons.sensors,
      color: alarm ? coral : blue,
    ),
    title: Text(
      detail == e['kind'] ? label(e['type']) : '${label(e['type'])} · $detail',
    ),
    subtitle: Text(
      '${clock(e['receivedAt'], date: true)}${e['late'] == true ? ' · Terlambat' : ''}',
    ),
    trailing: open ? const Icon(Icons.chevron_right) : null,
    onTap: open
        ? () => go(
            alarm
                ? '/riwayat/${e['ref']}'
                : '/riwayat/${e['eventId']}?jenis=kejadian',
          )
        : null,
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
              note('Rekaman saat kejadian'),
              txt(
                'Gas ${e['gas']?['rawAdc'] ?? '—'} ADC · Api ${e['flame']?['rawAdc'] ?? '—'} ADC',
              ),
              note(
                'Buzzer ${label(e['outputs']?['buzzer'])} · Relay ${relay(e['outputs'])} · Posisi katup tidak terukur',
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
                note('Pengakuan hanya untuk operator'),
              small,
              note(
                'Pengakuan hanya dicatat di riwayat. Alarm tetap mengikuti alat.',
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
