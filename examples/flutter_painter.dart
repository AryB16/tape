// Flutter CustomPainter consuming the exact plain-data Scene emitted by packages/core.
// Compare 1:1 with packages/render-canvas/painter.ts (browser Canvas 2D) and
// packages/render-svg/index.ts (Node SVG). Core owns all OHLC rules, scales, and hit-testing;
// porting to Flutter rewrites only this ~65-line painter + GestureDetector -> model.pan / zoom.
// Pass `ops` = scene.base, then scene.overlay + scene.legend.ops (or show scene.legend.lines
// as Text/Semantics widgets instead of painting legend.ops). Untested sketch: not compiled here.

import 'dart:ui' as ui;
import 'package:flutter/widgets.dart';

class TapeScenePainter extends CustomPainter {
  final List<Map<String, dynamic>> ops;
  final Map<String, Color> colors;
  final String fontFamily;
  final double fontSize;

  const TapeScenePainter({
    required this.ops,
    required this.colors,
    this.fontFamily = 'Manrope',
    this.fontSize = 12,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final fill = Paint()..style = PaintingStyle.fill;
    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeJoin = StrokeJoin.round;

    for (final op in ops) {
      switch (op['op'] as String) {
        case 'rects':
          final a = (op['xywh'] as List).cast<num>();
          final alpha = (op['alpha'] as num?)?.toDouble() ?? 1.0;
          fill.color = colors[op['style']]!.withValues(alpha: alpha);
          for (var i = 0; i < a.length; i += 4) {
            canvas.drawRect(Rect.fromLTWH(a[i].toDouble(), a[i + 1].toDouble(), a[i + 2].toDouble(), a[i + 3].toDouble()), fill);
          }
        case 'segments':
          final a = (op['xy'] as List).cast<num>();
          final alpha = (op['alpha'] as num?)?.toDouble() ?? 1.0;
          stroke
            ..color = colors[op['style']]!.withValues(alpha: alpha)
            ..strokeWidth = (op['width'] as num).toDouble();
          for (var i = 0; i < a.length; i += 4) {
            canvas.drawLine(Offset(a[i].toDouble(), a[i + 1].toDouble()), Offset(a[i + 2].toDouble(), a[i + 3].toDouble()), stroke);
          }
        case 'polyline':
          final a = (op['xy'] as List).cast<num>();
          if (a.length < 4) break;
          final alpha = (op['alpha'] as num?)?.toDouble() ?? 1.0;
          stroke
            ..color = colors[op['style']]!.withValues(alpha: alpha)
            ..strokeWidth = (op['width'] as num).toDouble();
          final path = Path();
          var pen = false;
          for (var i = 0; i < a.length; i += 2) {
            final x = a[i].toDouble(), y = a[i + 1].toDouble();
            if (x.isNaN || y.isNaN) { pen = false; continue; }
            pen ? path.lineTo(x, y) : path.moveTo(x, y);
            pen = true;
          }
          canvas.drawPath(path, stroke);
        case 'text':
          _drawText(canvas, op['text'] as String, Offset((op['x'] as num).toDouble(), (op['y'] as num).toDouble()),
              colors[op['style']]!, op['font'] as String, op['align'] as String, op['baseline'] as String);
        case 'label':
          final x = (op['x'] as num).toDouble(), y = (op['y'] as num).toDouble();
          final w = (op['w'] as num).toDouble(), h = (op['h'] as num).toDouble();
          fill.color = colors[op['bg']]!;
          canvas.drawRect(Rect.fromLTWH(x, y, w, h), fill);
          final align = op['align'] as String;
          final tx = align == 'left' ? x + 8 : align == 'right' ? x + w - 8 : x + w / 2;
          _drawText(canvas, op['text'] as String, Offset(tx, y + h / 2), colors[op['style']]!, op['font'] as String, align, 'middle');
        case 'clip':
          canvas.save();
          canvas.clipRect(Rect.fromLTWH(
              (op['x'] as num).toDouble(), (op['y'] as num).toDouble(), (op['w'] as num).toDouble(), (op['h'] as num).toDouble()));
        case 'unclip':
          canvas.restore();
      }
    }
  }

  void _drawText(Canvas canvas, String text, Offset at, Color color, String font, String align, String baseline) {
    final isTag = font == 'tag';
    final tp = TextPainter(
      text: TextSpan(
        text: text,
        style: TextStyle(
          fontFamily: fontFamily,
          fontSize: isTag ? (fontSize * 0.75).roundToDouble() : fontSize,
          fontWeight: isTag ? FontWeight.w600 : FontWeight.w500,
          fontFeatures: const [ui.FontFeature.tabularFigures()],
          color: color,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    final dx = align == 'right' ? -tp.width : align == 'center' ? -tp.width / 2 : 0.0;
    final dy = baseline == 'bottom' ? -tp.height : baseline == 'middle' ? -tp.height / 2 : 0.0;
    tp.paint(canvas, at.translate(dx, dy));
  }

  @override
  bool shouldRepaint(covariant TapeScenePainter old) => !identical(ops, old.ops);
}
