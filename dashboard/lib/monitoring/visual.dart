part of '../main.dart';

class Glass extends StatelessWidget {
  final Widget child;
  const Glass({super.key, required this.child});
  @override
  Widget build(BuildContext context) {
    final mobile = tiny(context);
    final solid =
        store.still || store.stale || MediaQuery.disableAnimationsOf(context);
    final radius = BorderRadius.circular(mobile ? 20 : 26);
    final lens = Container(
      padding: EdgeInsets.symmetric(
        horizontal: mobile ? 13 : 24,
        vertical: MediaQuery.sizeOf(context).height < 450
            ? 6
            : mobile
            ? 11
            : 19,
      ),
      decoration: BoxDecoration(
        color: solid
            ? store.incident != null
                  ? const Color(0xff392328)
                  : const Color(0xff213338)
            : null,
        borderRadius: radius,
        border: Border.all(
          color:
              (store.incident != null
                      ? coral
                      : store.stale
                      ? warn
                      : mint)
                  .withAlpha(80),
        ),
        gradient: solid
            ? null
            : const LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  Color(0x435ba999),
                  Color(0x66182426),
                  Color(0x332d6888),
                  Color(0x482c788a),
                ],
                stops: [0, .48, .84, 1],
              ),
      ),
      child: child,
    );
    return ClipRRect(
      borderRadius: radius,
      child: Container(
        decoration: const BoxDecoration(
          gradient: RadialGradient(
            center: Alignment(.45, -.8),
            radius: .96,
            colors: [Color(0xff2b5e50), Color(0xff1d292e)],
          ),
        ),
        foregroundDecoration: solid
            ? null
            : BoxDecoration(
                borderRadius: radius,
                border: Border.all(color: const Color(0x22d0fffa)),
                gradient: const RadialGradient(
                  center: Alignment(.84, -1.8),
                  radius: 1.44,
                  colors: [
                    Color(0x338efcec),
                    Color(0x02325857),
                    Color(0x00152a30),
                  ],
                ),
              ),
        child: solid || mobile
            ? lens
            : BackdropFilter(
                filter: ui.ImageFilter.blur(sigmaX: 13, sigmaY: 13),
                child: lens,
              ),
      ),
    );
  }
}

class Module extends StatefulWidget {
  const Module({super.key});
  @override
  State<Module> createState() => _Module();
}

class _Module extends State<Module> with SingleTickerProviderStateMixin {
  late final AnimationController pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 220),
    value: 1,
  );
  double tilt = 0;
  bool get frozen =>
      store.still || store.stale || MediaQuery.disableAnimationsOf(context);

  void rotate(double v) {
    if (!frozen && (v - tilt).abs() > .001) setState(() => tilt = v);
  }

  @override
  void dispose() {
    pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final fixed = frozen;
    if (fixed) {
      pulse.stop();
      tilt = 0;
    }
    return RepaintBoundary(
      child: MouseRegion(
        onHover: !fixed && !tiny(context)
            ? (e) =>
                  rotate((e.localPosition.dx / context.size!.width - .5) * .19)
            : null,
        onExit: (_) => rotate(0),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          excludeFromSemantics: true,
          onTap: fixed ? null : () => pulse.forward(from: 0),
          child: TweenAnimationBuilder<double>(
            tween: Tween(end: tilt),
            duration: Duration(milliseconds: fixed ? 0 : 155),
            curve: Curves.easeOutCubic,
            builder: (_, v, child) => AnimatedBuilder(
              animation: pulse,
              builder: (_, _) {
                final wave = fixed || !pulse.isAnimating
                    ? 0.0
                    : math.sin(math.pi * pulse.value);
                return CustomPaint(
                  painter: SensorPainter(
                    fixed ? 0 : (v + .102 * wave).clamp(-.104, .104),
                    wave,
                    store.incident != null,
                    store.stale,
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}

class SensorPainter extends CustomPainter {
  final double tilt, lift;
  final bool alert, stale;
  SensorPainter(this.tilt, this.lift, this.alert, this.stale);
  static final holes = [
    for (int row = -7; row <= 7; row++)
      for (int col = -7; col <= 7; col++)
        Offset(col * 4.4 + (row.isOdd ? 2.2 : 0), row * 4.4),
  ].where((p) => p.distanceSquared < 1030).toList(growable: false);
  @override
  void paint(Canvas c, Size s) {
    c.translate(s.width / 2, s.height / 2);
    final scale = math.min(s.width / 236, s.height / 154);
    c.scale(scale);
    c.translate(tilt * 36, 8 - lift * 7);
    if (!stale && !alert) {
      final halo = Rect.fromCenter(
        center: Offset(tilt * 210, -18),
        width: 303,
        height: 151,
      );
      c.drawOval(
        halo,
        Paint()
          ..shader = RadialGradient(
            colors: [
              mint.withAlpha(38 + (lift * 35).round()),
              mint.withAlpha(0),
            ],
          ).createShader(halo),
      );
    }
    final a = -.32 + tilt, sa = math.sin(a), ca = math.cos(a);
    Offset project(double x, double y, double z) {
      final depth = sa * x + ca * y;
      final f = 510 / (510 - depth * .68 - z * .25);
      return Offset((ca * x - sa * y) * f, (depth * .57 - z * .82) * f);
    }

    final led = alert
        ? coral
        : stale
        ? muted
        : mint;
    void face(List<Offset> pts, List<Color> colors) {
      final path = Path()..addPolygon(pts, true);
      c.drawPath(
        path,
        Paint()
          ..shader = LinearGradient(colors: colors)
              .createShader(path.getBounds()),
      );
      c.drawPath(
        path,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = .7
          ..color = white.withAlpha(65),
      );
    }

    c.drawOval(
      Rect.fromLTWH(-111 - tilt * 60, -38 + lift * 8, 235, 107),
      Paint()
        ..color = Colors.black54
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 14),
    );
    void block(
      double x,
      double y,
      double z,
      double w,
      double h,
      double d,
      Color col,
    ) {
      List<Offset> corners(double level) => [
        project(x, y, level),
        project(x + w, y, level),
        project(x + w, y + h, level),
        project(x, y + h, level),
      ];
      final l = corners(z), u = corners(z + d);
      for (int n in [3, 2]) {
        final j = (n + 1) % 4;
        face(
          [l[n], l[j], u[j], u[n]],
          [Color.lerp(col, Colors.black, .72)!, col],
        );
      }
      face(u, [col, Color.lerp(col, Colors.white, .18)!, col]);
    }

    block(-100, -50, -9, 200, 100, 10, const Color(0xff12615b));
    final trace = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.1
      ..color = const Color(0x94b6d0a2);
    for (int n = 0; n < 5; n++) {
      final y = -29.0 + n * 14;
      c.drawPath(
        Path()..addPolygon([
          project(50, y, 2),
          project(41, y, 2),
          project(35, y + 6, 2),
          project(-10, y + 6, 2),
        ], false),
        trace,
      );
      c.drawCircle(
        project(51, y, 2),
        1.8,
        Paint()..color = const Color(0xffecd6a2),
      );
    }
    for (double x in [-88.0, 85.0]) {
      for (double y in [-39.0, 39.0]) {
        c.drawCircle(
          project(x, y, 2),
          5,
          Paint()..color = const Color(0xffc7af80),
        );
        c.drawCircle(project(x, y, 2), 3, Paint()..color = bg);
      }
    }
    for (int i = 0; i < 5; i++) {
      block(55, -33 + i * 14, 1, 19, 8, 5, bg);
      block(75, -33 + i * 14, 1, 5, 8, 5, muted);
    }
    block(7, -24, 1, 35, 26, 11, const Color(0xff132534));
    block(12, 16, 1, 24, 11, 6, led);
    c.drawCircle(
      project(24, 21, 7),
      11,
      Paint()
        ..color = led
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 11),
    );
    // The front and rear arcs are projected separately. Only visible faces
    // are shaded, instead of rebuilding a solid stack of 75 discs per frame.
    List<Offset> arc(double z, double radius, {bool back = false}) => [
      for (int n = 0; n <= 24; n++)
        project(
          -38 + radius * math.cos(n * math.pi / 24 - a + (back ? math.pi : 0)),
          radius * math.sin(n * math.pi / 24 - a + (back ? math.pi : 0)),
          z,
        ),
    ];
    void barrel(double low, double top, double radius, List<Color> colors) {
      final side = Path()
        ..addPolygon([...arc(low, radius), ...arc(top, radius).reversed], true);
      final highlights = LinearGradient(
        begin: Alignment(-1 + tilt * 1.9, 0),
        end: Alignment(1 + tilt * 1.7, 0),
        colors: colors,
      );
      c.drawPath(
        side,
        Paint()..shader = highlights.createShader(side.getBounds()),
      );
      face([...arc(top, radius), ...arc(top, radius, back: true)], colors);
    }

    const metal = [
      Color(0xff52636c),
      Color(0xffbfdfdf),
      Color(0xfff6fffe),
      Color(0xffafc2c9),
      Color(0xff53636e),
      Color(0xff384654),
      Color(0xff9dbfc2),
    ];
    barrel(1, 13, 43, [bg, line, const Color(0xff0c1722)]);
    barrel(13, 70, 37, metal);
    final rim = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1;
    for (double z = 16; z <= 68; z += s.width < 130 ? 7 : 4) {
      c.drawPath(
        Path()..addPolygon(arc(z, 37), false),
        rim..color = Colors.black38,
      );
      c.drawPath(
        Path()..addPolygon(arc(z + 1.1, 37), false),
        rim..color = white.withAlpha(83),
      );
    }
    barrel(69, 75, 39, metal);
    face(
      [...arc(75, 36), ...arc(75, 36, back: true)],
      [muted, white, const Color(0xff9fbbc0)],
    );
    final mesh = Paint()..color = const Color(0xff354852);
    c.drawPoints(
      ui.PointMode.points,
      [for (final hole in holes) project(-38 + hole.dx, hole.dy, 75)],
      mesh
        ..strokeCap = StrokeCap.round
        ..strokeWidth = 3,
    );
  }

  @override
  bool shouldRepaint(SensorPainter old) =>
      old.tilt != tilt ||
      old.lift != lift ||
      old.alert != alert ||
      old.stale != stale;
}

class Credits extends StatelessWidget {
  const Credits({super.key});
  @override
  Widget build(BuildContext context) => const Center(
    child: Text(
      'Dibuat oleh Fijar Satria Pinandita Mangkauna · Faiz · Abdul',
      textAlign: TextAlign.center,
      style: TextStyle(fontSize: 12, height: 1.55, color: muted),
    ),
  );
}

class GuardMark extends StatelessWidget {
  final double size;
  const GuardMark(this.size, {super.key});
  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: size,
    child: CustomPaint(painter: _ShieldFlame()),
  );
}

class _ShieldFlame extends CustomPainter {
  @override
  void paint(Canvas c, Size s) {
    c.scale(s.width / 48);
    final shield = Path()
      ..moveTo(24, 2)
      ..lineTo(44, 10)
      ..lineTo(44, 22)
      ..quadraticBezierTo(44, 38, 24, 46)
      ..quadraticBezierTo(4, 38, 4, 22)
      ..lineTo(4, 10)
      ..close();
    final flame = Path()
      ..moveTo(24, 38)
      ..cubicTo(7, 32, 23, 19, 22, 11)
      ..quadraticBezierTo(30, 16, 29, 24)
      ..lineTo(34, 20)
      ..quadraticBezierTo(39, 32, 24, 38)
      ..close();
    c.drawPath(
      shield,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xffc7ffef), mint, Color(0xff57b3ff)],
        ).createShader(const Rect.fromLTWH(0, 0, 48, 48)),
    );
    c.drawPath(flame, Paint()..color = bg);
    c.drawPath(
      Path()
        ..moveTo(24, 36)
        ..quadraticBezierTo(18, 33, 25, 25)
        ..quadraticBezierTo(31, 33, 24, 36),
      Paint()..color = mint,
    );
  }

  @override
  bool shouldRepaint(_ShieldFlame old) => false;
}

class Frost extends StatelessWidget {
  final Widget child;
  final double radius;
  const Frost({super.key, required this.child, this.radius = 30});
  @override
  Widget build(BuildContext context) {
    final edge = BorderRadius.circular(radius);
    final surface = DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: edge,
        border: Border.all(color: const Color(0x42dbf8ff)),
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xc0355062), Color(0xda142937), Color(0xc524394b)],
        ),
      ),
      child: child,
    );
    return ClipRRect(
      borderRadius: edge,
      child: MediaQuery.highContrastOf(context)
          ? ColoredBox(color: bg, child: surface)
          : BackdropFilter(
              filter: ui.ImageFilter.blur(sigmaX: 14, sigmaY: 14),
              child: surface,
            ),
    );
  }
}

class LiveDot extends StatefulWidget {
  const LiveDot({super.key});
  @override
  State<LiveDot> createState() => _LiveDot();
}

class _LiveDot extends State<LiveDot> with SingleTickerProviderStateMixin {
  late final pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1900),
  );
  @override
  void dispose() {
    pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final animate =
        !store.still &&
        !store.stale &&
        !MediaQuery.disableAnimationsOf(context);
    if (animate && !pulse.isAnimating) pulse.repeat();
    if (!animate) pulse.stop();
    return RepaintBoundary(
      child: SizedBox.square(
        dimension: 20,
        child: AnimatedBuilder(
          animation: pulse,
          builder: (_, child) => Stack(
            alignment: Alignment.center,
            children: [
              if (animate)
                Container(
                  width: 9 + 11 * pulse.value,
                  height: 9 + 11 * pulse.value,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(
                      width: 1.6,
                      color: mint.withAlpha((200 * (1 - pulse.value)).round()),
                    ),
                  ),
                ),
              child!,
            ],
          ),
          child: const DecoratedBox(
            decoration: BoxDecoration(color: mint, shape: BoxShape.circle),
            child: SizedBox.square(dimension: 8),
          ),
        ),
      ),
    );
  }
}

class SensorSwitch extends StatefulWidget {
  final bool fire;
  final ValueChanged<bool> select;
  const SensorSwitch(this.fire, this.select, {super.key});
  @override
  State<SensorSwitch> createState() => _SensorSwitch();
}

class _SensorSwitch extends State<SensorSwitch> {
  double? drag;
  @override
  Widget build(BuildContext context) {
    final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
    final progress = drag ?? (widget.fire ? 1.0 : 0.0);
    final duration = drag != null || MediaQuery.disableAnimationsOf(context)
        ? Duration.zero
        : const Duration(milliseconds: 230);
    return SizedBox(
      width: 188 * scale,
      child: Frost(
        child: LayoutBuilder(
          builder: (context, b) {
            void track(Offset p) => setState(
              () => drag = (p.dx / b.maxWidth * 2 - .5).clamp(0.0, 1.0),
            );
            return GestureDetector(
              excludeFromSemantics: true,
              onHorizontalDragStart: (e) => track(e.localPosition),
              onHorizontalDragUpdate: (e) => track(e.localPosition),
              onHorizontalDragCancel: () => setState(() => drag = null),
              onHorizontalDragEnd: (e) {
                final speed = e.primaryVelocity ?? 0;
                widget.select(
                  speed.abs() > 350 ? speed > 0 : (drag ?? progress) >= .5,
                );
                setState(() => drag = null);
              },
              child: Stack(
                children: [
                  Positioned.fill(
                    child: Padding(
                      padding: const EdgeInsets.all(4),
                      child: AnimatedAlign(
                        alignment: Alignment(progress * 2 - 1, 0),
                        duration: duration,
                        curve: Curves.easeOutCubic,
                        child: FractionallySizedBox(
                          widthFactor: .5,
                          heightFactor: 1,
                          child: AnimatedContainer(
                            duration: duration,
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(32),
                              border: Border.all(color: white.withAlpha(160)),
                              gradient: LinearGradient(
                                begin: Alignment.topLeft,
                                end: Alignment.bottomRight,
                                colors: [
                                  Color.lerp(
                                    white,
                                    Color.lerp(mint, warn, progress),
                                    .55,
                                  )!,
                                  Color.lerp(mint, warn, progress)!,
                                ],
                              ),
                              boxShadow: [
                                BoxShadow(
                                  color: Color.lerp(
                                    mint,
                                    warn,
                                    progress,
                                  )!.withAlpha(62),
                                  blurRadius: 13,
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  Row(
                    children: [
                      for (final fire in [false, true])
                        Expanded(
                          child: Semantics(
                            selected: fire == widget.fire,
                            child: TextButton(
                              onPressed: () => widget.select(fire),
                              style: TextButton.styleFrom(
                                minimumSize: const Size(42, 48),
                                padding: const EdgeInsets.symmetric(
                                  vertical: 10,
                                ),
                                foregroundColor: fire == (progress >= .5)
                                    ? bg
                                    : white,
                              ),
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  if (b.maxWidth >= 166 * scale) ...[
                                    Icon(
                                      fire
                                          ? Icons.local_fire_department_rounded
                                          : Icons.air_rounded,
                                      size: 18,
                                    ),
                                    const SizedBox(width: 5),
                                  ],
                                  Flexible(
                                    child: Text(
                                      fire ? 'Api' : 'Gas',
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}
