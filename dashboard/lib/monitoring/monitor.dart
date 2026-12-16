part of '../main.dart';

class Monitor extends StatelessWidget {
  const Monitor({super.key});
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, b) {
      final t = store.t,
          i = store.incident,
          sc = MediaQuery.textScalerOf(context).scale(14) / 14;
      final landscape =
          MediaQuery.sizeOf(context).height < 450 && b.maxWidth >= 520 * sc;
      final w = b.maxWidth;
      final cols = w >= 280 * sc ? 2 : 1;
      final compact = w < 850;
      final narrowCard = ((w - (cols - 1) * 8) / cols) / sc < 171;
      final mobile = w < 500 || landscape;
      final spacing = SizedBox(height: mobile ? 10 : 16);
      final stale = store.stale;
      final state = i == null && !store.connected
          ? 'Menunggu koneksi'
          : status(t, i, store.online, store.age);
      final tone = i != null
          ? coral
          : store.stale || state != 'Tidak ada alarm aktif'
          ? warn
          : mint;
      final gas = t?['gas'], flame = t?['flame'];
      final message = col([
        flow([
          Icon(
            i != null ? Icons.warning_amber_rounded : Icons.shield_outlined,
            color: tone,
            size: mobile ? 17 : 21,
          ),
          txt(
            'STATUS PEMANTAUAN',
            size: 12,
            weight: FontWeight.w700,
            color: tone,
          ),
        ]),
        SizedBox(height: mobile ? 4 : 8),
        txt(
          state,
          size: landscape
              ? 26
              : w >= 850
              ? 39
              : w >= 500
              ? 36
              : w >= 358
              ? 29
              : w >= 324
              ? 27
              : 25,
          font: w >= 850 ? 'Inter' : condensed,
          weight: FontWeight.w700,
        ),
        SizedBox(height: mobile ? 3 : 8),
        if (i != null)
          txt(
            '${stale ? 'Status terakhir' : 'Pemicu'} · ${causes(i['causes'])} · ${clock(i['openedAt'])} WIB',
            color: coral,
          )
        else if (stale)
          txt(
            t == null
                ? 'Menunggu sampel pertama'
                : 'Kondisi kini belum diketahui',
            color: warn,
            size: 13,
          )
        else if (state != 'Tidak ada alarm aktif')
          note('Buka Perangkat untuk memeriksa sensor.')
        else
          note(
            mobile
                ? 'Kedua sensor siap'
                : 'Kedua sensor aktif. Data diperbarui secara langsung.',
          ),
        if (!stale && t?['clockSynced'] == false)
          txt('Jam perangkat belum sinkron', color: warn, size: 13),
        if (i != null)
          action(
            'Lihat kejadian',
            () => go('/riwayat/${i['incidentId']}'),
            icon: Icons.arrow_forward,
          ),
      ]);
      String reading(dynamic channel) {
        if (stale) return 'Data terakhir';
        if (channel?['detected'] == null) return label(channel?['health']);
        return channel['detected'] ? 'Terdeteksi' : 'Tidak terdeteksi';
      }

      final cards = [
        (
          Icons.air_rounded,
          'Gas',
          "${gas?['rawAdc'] ?? '—'} ADC",
          reading(gas),
          gas?['detected'] == true ? coral : mint,
        ),
        (
          Icons.local_fire_department_outlined,
          'Api',
          "${flame?['rawAdc'] ?? '—'} ADC",
          reading(flame),
          flame?['detected'] == true ? coral : warn,
        ),
      ];
      final events = box(
        col([
          flow([
            const Icon(Icons.history_rounded, color: blue),
            title('Kejadian terakhir'),
          ]),
          small,
          if (store.data['recent'].isEmpty) note('Belum ada kejadian tercatat'),
          for (final e in store.data['recent'])
            eventTile(e, last: e == store.data['recent'].last),
          action(
            'Lihat riwayat',
            () => go('/riwayat'),
            icon: Icons.arrow_forward,
          ),
        ]),
      );
      return col([
        Glass(
          child: Row(
            children: [
              Expanded(child: message),
              if (landscape && i == null)
                SizedBox(width: 118, height: 71, child: Module())
              else if (!landscape && w >= 510 * sc)
                SizedBox(
                  width: w >= 770 ? 308 : 190,
                  height: w >= 770 ? 164 : 124,
                  child: Module(),
                )
              else if (w >= 282 * sc && i == null && !stale)
                SizedBox(
                  width: w >= 358
                      ? 101
                      : w >= 324
                      ? 85
                      : 70,
                  height: w >= 336 ? 78 : 62,
                  child: Module(),
                ),
            ],
          ),
        ),
        spacing,
        if (stale) ...[
          txt(
            t == null
                ? 'Belum ada data'
                : 'Status terakhir · ${store.ageLabel}',
            color: warn,
            size: 13,
          ),
          small,
        ],
        if (!stale &&
            i == null &&
            (gas?['health'] == 'fault' || flame?['health'] == 'fault'))
          badge('Gangguan sensor', Icons.warning_amber_rounded, warn),
        for (int row = 0; row < cards.length; row += cols) ...[
          if (row > 0) SizedBox(height: compact ? 8 : 12),
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final c in cards.skip(row).take(cols)) ...[
                  if (c != cards[row]) SizedBox(width: compact ? 8 : 12),
                  Expanded(
                    child: Semantics(
                      container: true,
                      child: box(
                        Row(
                          children: [
                            Expanded(
                              child: col([
                                flow([
                                  Icon(
                                    c.$1,
                                    color: stale ? muted : c.$5,
                                    size: compact ? 20 : 24,
                                  ),
                                  txt(
                                    c.$2,
                                    size: compact ? 15 : 18,
                                    weight: FontWeight.w700,
                                  ),
                                ]),
                                SizedBox(height: compact ? 6 : 10),
                                txt(
                                  c.$4,
                                  size: narrowCard
                                      ? 15
                                      : compact
                                      ? 18
                                      : 23,
                                  color: stale
                                      ? muted
                                      : c.$4 == 'Terdeteksi'
                                      ? coral
                                      : c.$4 == 'Tidak terdeteksi'
                                      ? mint
                                      : warn,
                                  weight: FontWeight.w700,
                                ),
                                SizedBox(height: compact ? 4 : 6),
                                txt(
                                  c.$3.startsWith('-')
                                      ? 'Belum ada angka'
                                      : 'Sinyal ${c.$3}',
                                  size: narrowCard ? 12 : 14,
                                  color: muted,
                                ),
                              ]),
                            ),
                            if (!stale &&
                                w >= 820 * sc &&
                                (store.data['traces'] as List?)?.isNotEmpty ==
                                    true)
                              SizedBox(
                                width: math.min(w * .16, 206),
                                child: col([
                                  CustomPaint(
                                    size: Size(math.min(w * .16, 206), 52),
                                    painter: SignalTrace(
                                      store.data['traces'],
                                      c.$2 == 'Api',
                                      c.$5,
                                    ),
                                  ),
                                  small,
                                  txt(
                                    '1 menit terakhir',
                                    size: 12,
                                    color: muted,
                                  ),
                                ]),
                              ),
                          ],
                        ),
                        pad: landscape
                            ? 8
                            : narrowCard
                            ? 9
                            : compact
                            ? 12
                            : 18,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
        spacing,
        if (t != null)
          box(
            flow([
              Icon(Icons.volume_up_outlined, color: blue, size: 18),
              txt(
                'Buzzer ${stale ? 'terakhir: ' : ''}${label(t['outputs']?['buzzer']).toLowerCase()}',
                size: 13,
              ),
              Icon(Icons.toggle_off_outlined, color: blue, size: 18),
              txt(
                'Relay ${stale ? 'terakhir: ' : ''}${relay(t['outputs']).toLowerCase()}',
                size: 13,
              ),
              note('Status keluaran firmware; posisi katup tidak terukur.'),
            ]),
            pad: 12,
          ),
        spacing,
        if (w >= 880 * sc)
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(flex: 2, child: Trend()),
              const SizedBox(width: 16),
              Expanded(child: events),
            ],
          )
        else ...[
          Trend(),
          gap,
          events,
        ],
        small,
        flow([
          action(
            'Atur alarm dan katup',
            () => go('/perangkat?tab=alarm'),
            icon: Icons.tune_rounded,
          ),
          action('Buka perangkat', () => go('/perangkat'), icon: Icons.memory),
        ]),
      ]);
    },
  );
}

class Trend extends StatefulWidget {
  const Trend({super.key});
  @override
  State<Trend> createState() => _Trend();
}

class _Trend extends State<Trend> {
  int mins = 5, revision = -1;
  List<Json> points = [];
  String? selected, error;
  String last = '';
  bool focus = false, loading = true;
  final pending = <int>{};
  bool queued = false, fire = false, table = false, limits = false;
  String get channel => fire ? 'api' : 'gas';
  void select(bool flame) {
    if (flame == fire) return;
    setState(() {
      fire = flame;
      selected = null;
    });
  }

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void didUpdateWidget(Trend old) {
    super.didUpdateWidget(old);
    if (revision != store.revision || last != (store.t?['receivedAt'] ?? '')) {
      load();
    }
  }

  // One request per range. New samples schedule a single follow-up, without
  // cancelling a usable response when the network is slower than telemetry.
  Future<void> load() async {
    revision = store.revision;
    last = store.t?['receivedAt'] ?? '';
    final range = mins;
    if (!pending.add(range)) {
      queued = true;
      return;
    }
    queued = false;
    try {
      final data = await api('${store.device}/samples?range=${range}m');
      if (!mounted || range != mins) return;
      points = (data['items'] as List).cast<Json>();
      error = null;
    } catch (e) {
      if (!mounted || range != mins) return;
      error = 'Grafik gagal diperbarui';
    } finally {
      pending.remove(range);
      if (mounted && range == mins) {
        setState(() => loading = false);
        if (queued) unawaited(load());
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final now = store.now.millisecondsSinceEpoch, window = mins * 60000;
    final recent = points
        .where(
          (p) => DateTime.parse(p['at']).millisecondsSinceEpoch >= now - window,
        )
        .toList();
    final visible = fire
        ? recent
              .map<Json>(
                (p) => {
                  'at': p['at'],
                  'value': p['flame'],
                  'threshold': p['flameThreshold'],
                  'gap': p['flameGap'],
                  'detected': p['flameDetected'],
                },
              )
              .toList()
        : recent;
    final valid = visible.where((p) => p['value'] != null).toList();
    final values = valid.map((p) => p['value'] as int).toList();
    final idx = valid.lastIndexWhere((p) => p['at'] == selected);
    final pinned = idx >= 0;
    final index = idx < 0 ? valid.length - 1 : idx;
    final current = valid.isEmpty ? null : valid[index];
    final limit = current?['threshold'] as int?;
    final baseline = current?['baseline'] as int?;
    final delta = baseline != null
        ? (current!['value'] as int) - baseline
        : null;
    final tone = fire ? warn : mint;
    final info = current == null
        ? loading
              ? 'Memuat grafik…'
              : error ?? 'Belum ada data yang bisa ditampilkan'
        : '${clock(current['at'])} WIB · ${current['value']} ADC';
    return box(
      col([
        LayoutBuilder(
          builder: (context, b) {
            final sc = MediaQuery.textScalerOf(context).scale(14) / 14;
            final compact = b.maxWidth < 376 * sc;
            final minimal = b.maxWidth < 316 * sc;
            return Wrap(
              spacing: minimal ? 2 : 7,
              runSpacing: 4,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                if (b.maxWidth >= 620 * sc)
                  txt('Tren sensor', size: 19, weight: FontWeight.w700),
                SensorSwitch(fire, select),
                if (b.maxWidth < 425 * sc)
                  const SizedBox(width: double.infinity, height: 0),
                for (final m in [1, 5, 15])
                  ChoiceChip(
                    padding: EdgeInsets.symmetric(horizontal: minimal ? 2 : 5),
                    labelPadding: const EdgeInsets.symmetric(horizontal: 4),
                    label: Semantics(
                      label: '$m menit',
                      excludeSemantics: true,
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minWidth: 32),
                        child: Text(
                          minimal
                              ? '${m}m'
                              : compact
                              ? '$m mnt'
                              : '$m menit',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 13,
                            color: mins == m ? bg : white,
                          ),
                        ),
                      ),
                    ),
                    selected: mins == m,
                    showCheckmark: false,
                    onSelected: (_) {
                      if (mins == m) return;
                      setState(() {
                        mins = m;
                        selected = null;
                        error = null;
                        loading = true;
                        points = [];
                      });
                      load();
                    },
                  ),
              ],
            );
          },
        ),
        small,
        if (values.isNotEmpty)
          note(
            'Sinyal $channel  ·  Min ${values.reduce(math.min)}   Maks ${values.reduce(math.max)} ADC',
          ),
        if (error != null && !loading)
          action(
            values.isEmpty
                ? 'Grafik gagal dimuat · Coba lagi'
                : 'Data terakhir · Coba lagi',
            () {
              setState(() => loading = true);
              load();
            },
            icon: Icons.refresh,
          ),
        if (loading) const LinearProgressIndicator(),
        if (values.isEmpty)
          Semantics(
            container: true,
            liveRegion: true,
            child: SizedBox(
              height: 128,
              child: Center(
                child: note(
                  loading
                      ? info
                      : error != null
                      ? 'Periksa koneksi untuk memuat data.'
                      : info,
                ),
              ),
            ),
          )
        else ...[
          Semantics(
            label: 'Grafik $channel. Gunakan panah kiri dan kanan.',
            value: info,
            child: Focus(
              onFocusChange: (v) => setState(() => focus = v),
              onKeyEvent: (_, e) {
                if (e is KeyDownEvent &&
                    valid.isNotEmpty &&
                    [
                      LogicalKeyboardKey.arrowLeft,
                      LogicalKeyboardKey.arrowRight,
                    ].contains(e.logicalKey)) {
                  final step = e.logicalKey == LogicalKeyboardKey.arrowLeft
                      ? -1
                      : 1;
                  setState(
                    () => selected =
                        valid[(index + step)
                            .clamp(0, valid.length - 1)
                            .toInt()]['at'],
                  );
                  return KeyEventResult.handled;
                }
                return KeyEventResult.ignored;
              },
              child: LayoutBuilder(
                builder: (context, b) {
                  void pick(Offset p) {
                    if (valid.isEmpty) return;
                    final at =
                        now -
                        window +
                        window * ((p.dx - 44) / (b.maxWidth - 56)).clamp(0, 1);
                    double distance(Json x) =>
                        (DateTime.parse(x['at']).millisecondsSinceEpoch - at)
                            .abs()
                            .toDouble();
                    setState(
                      () => selected = valid.reduce(
                        (a, b) => distance(a) < distance(b) ? a : b,
                      )['at'],
                    );
                  }

                  return MouseRegion(
                    onHover: (e) => pick(e.localPosition),
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTapDown: (e) => pick(e.localPosition),
                      onHorizontalDragUpdate: (e) => pick(e.localPosition),
                      child: Container(
                        height: 180,
                        decoration: BoxDecoration(
                          border: focus ? Border.all(color: blue) : null,
                        ),
                        child: RepaintBoundary(
                          child: CustomPaint(
                            size: Size(b.maxWidth, 180),
                            painter: Chart(
                              visible,
                              now,
                              window,
                              current,
                              tone,
                              limits,
                            ),
                          ),
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
          flow([
            badge(
              pinned
                  ? 'Dipilih · $info'
                  : store.stale ||
                        error != null ||
                        visible.last['value'] == null
                  ? 'Terakhir · $info'
                  : info,
              Icons.show_chart,
              store.stale || error != null ? warn : tone,
            ),
            if (pinned)
              action('Terkini', () => setState(() => selected = null)),
          ]),
          small,
          if (delta != null)
            txt(
              '${delta > 0 ? '+' : ''}$delta ADC dari acuan $baseline',
              color: tone,
              size: 13,
            ),
          if (store.stale || error != null || visible.last['value'] == null)
            txt(
              'Data historis · kondisi terkini belum diketahui',
              color: warn,
              size: 13,
            )
          else if (current != null && pinned)
            note(
              '${fire ? 'Api' : 'Gas'} pada sampel ini · ${current['detected'] == true ? 'Terdeteksi' : 'Tidak terdeteksi'}',
            ),
          if (limit != null)
            flow([
              note(
                'Batas deteksi $channel · $limit ADC atau lebih ${fire ? 'rendah' : 'tinggi'}',
              ),
              action(
                limits ? 'Sembunyikan ambang' : 'Tampilkan ambang',
                () => setState(() => limits = !limits),
                icon: Icons.show_chart,
              ),
            ]),
        ],
        note(
          fire
              ? 'ADC menunjukkan sinyal listrik yang dibaca alat. Angka yang lebih rendah berarti respons sensor lebih kuat. Angka ini tidak menunjukkan ukuran api.'
              : 'ADC menunjukkan sinyal listrik yang dibaca alat. Angka yang lebih tinggi berarti respons sensor lebih kuat. Kadar gas dalam ppm belum diukur.',
        ),

        if (recent.isNotEmpty)
          action(
            table ? 'Tutup tabel' : 'Lihat tabel sampel',
            () => setState(() => table = !table),
            icon: table ? Icons.expand_less : Icons.expand_more,
          ),
        if (table && recent.isNotEmpty) ...[
          note('Maksimal 8 sampel terbaru · tanda — berarti data belum valid'),
          small,
          Table(
            columnWidths: const {0: FlexColumnWidth(1.2)},
            children: [
              TableRow(
                children: [note('WIB'), note('Gas ADC'), note('Api ADC')],
              ),
              for (final row in recent.reversed.take(8))
                TableRow(
                  children: [
                    for (final value in [
                      clock(row['at']),
                      row['value'],
                      row['flame'],
                    ])
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: txt('${value ?? '—'}', font: mono, size: 13),
                      ),
                  ],
                ),
            ],
          ),
        ],
      ]),
      pad: tiny(context) ? 12 : 20,
    );
  }
}

class Chart extends CustomPainter {
  final List<Json> points;
  final int now, span;
  final Json? selected;
  final Color tone;
  final bool limits;
  Chart(
    this.points,
    this.now,
    this.span,
    this.selected,
    this.tone,
    this.limits,
  );
  @override
  void paint(Canvas c, Size s) {
    final v = points.map((p) => p['value']).whereType<int>().toList();
    if (v.isEmpty) return;
    if (limits) v.addAll(points.map((p) => p['threshold']).whereType<int>());
    final low = math.max(0, (v.reduce(math.min) ~/ 50) * 50 - 20),
        high = math.min(4095, (v.reduce(math.max) ~/ 50) * 50 + 70);
    final w = s.width - 56, h = s.height - 40;
    final paint = Paint()
      ..color = line
      ..strokeWidth = 1;
    void text(String t, double x, double y) {
      (TextPainter(
        text: TextSpan(
          text: t,
          style: const TextStyle(fontFamily: mono, color: muted, fontSize: 10),
        ),
        textDirection: TextDirection.ltr,
      )..layout()).paint(c, Offset(x, y));
    }

    for (int i = 0; i <= 4; i++) {
      final y = 14 + h * i / 4;
      c.drawLine(Offset(44, y), Offset(44 + w, y), paint);
      text('${(high - (high - low) * i / 4).round()}', 0, y - 7);
    }
    for (int i = 0; i <= 2; i++)
      text(
        clock(
          DateTime.fromMillisecondsSinceEpoch(
            now - span + i * span ~/ 2,
            isUtc: true,
          ).toIso8601String(),
        ).substring(0, 5),
        31 + (w - 8) * i / 2,
        20 + h,
      );
    c.save();
    c.clipRect(Rect.fromLTRB(40, 0, s.width, s.height));
    final shade = Paint()
      ..shader = LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [tone.withAlpha(80), tone.withAlpha(0)],
      ).createShader(Rect.fromLTWH(44, 14, w, h));
    Offset? prev;
    int? prevLimit;
    final guide = Paint()
      ..color = coral
      ..strokeWidth = 1.5;
    for (final p in points) {
      if (p['gap'] == true || p['value'] == null) prev = null;
      if (p['value'] == null) continue;
      final x =
          44 +
          w *
              (1 -
                  (now - DateTime.parse(p['at']).millisecondsSinceEpoch) /
                      span);
      final point = Offset(
        x,
        14 + h * (high - (p['value'] as int)) / (high - low),
      );
      final threshold = p['threshold'] as int?;
      if (limits &&
          threshold != null &&
          prev != null &&
          threshold == prevLimit) {
        final y = 14 + h * (high - threshold) / (high - low);
        c.drawLine(Offset(prev.dx, y), Offset(point.dx, y), guide);
      }
      prevLimit = threshold;
      if (prev != null) {
        c.drawPath(
          Path()
            ..moveTo(prev.dx, 14 + h)
            ..lineTo(prev.dx, prev.dy)
            ..lineTo(point.dx, point.dy)
            ..lineTo(point.dx, 14 + h)
            ..close(),
          shade,
        );
        c.drawLine(
          prev,
          point,
          paint
            ..color = tone
            ..strokeWidth = 2,
        );
      }
      c.drawCircle(
        point,
        p == selected ? 5 : 1.35,
        paint..color = p['detected'] == true ? coral : tone,
      );
      if (p == selected)
        c.drawLine(
          Offset(x, 14),
          Offset(x, 14 + h),
          paint
            ..color = blue.withAlpha(150)
            ..strokeWidth = 1,
        );
      prev = point;
    }
    c.restore();
  }

  @override
  bool shouldRepaint(Chart old) =>
      old.limits != limits ||
      old.tone != tone ||
      old.now != now ||
      old.span != span ||
      old.selected != selected ||
      old.points != points;
}

class SignalTrace extends CustomPainter {
  final List samples;
  final bool fire;
  final Color tone;
  SignalTrace(this.samples, this.fire, this.tone);
  @override
  void paint(Canvas canvas, Size size) {
    final channel = fire ? 2 : 1;
    final values = samples.map((s) => s[channel]).whereType<int>();
    if (values.isEmpty) return;
    final low = values.reduce(math.min) - 8;
    final span = values.reduce(math.max) + 8 - low;
    final end = samples.last[0] as int;
    final path = Path();
    final paint = Paint()
      ..color = tone
      ..strokeWidth = 2
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    Offset? last;
    for (final sample in samples) {
      final value = sample[channel] as int?;
      if (value == null) {
        last = null;
        continue;
      }
      final x =
          (size.width - 12) * (1 - (end - (sample[0] as int)) / 60000) + 6;
      final y = (size.height - 12) * (1 - (value - low) / span) + 6;
      if (last == null || sample[fire ? 4 : 3] == true) {
        path.moveTo(x, y);
      } else {
        path.lineTo(x, y);
      }
      last = Offset(x, y);
    }
    canvas.drawPath(path, paint);
    if (last != null) {
      canvas.drawCircle(last, 6, Paint()..color = tone.withAlpha(50));
      canvas.drawCircle(last, 3, Paint()..color = tone);
    }
  }

  @override
  bool shouldRepaint(SignalTrace old) =>
      samples != old.samples || tone != old.tone || fire != old.fire;
}
