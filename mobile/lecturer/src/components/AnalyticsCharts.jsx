import { useState } from 'react'
import { View, Text, StyleSheet, Platform } from 'react-native'
import Svg, { Circle, G, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg'
import { C } from '../theme'

// Charts of the lecturer Analytics tab (plan-shino.md S66), drawn with react-native-svg. The data comes from the
// builders in services/analytics.js; every chart has a legend or labels and an accessibility label with its data.

export const TONE_COLOR = { good: C.green, near: C.orange, bad: C.red, none: C.gray400 }

// SVG text in a browser would otherwise fall back to a serif font
const FONT = Platform.OS === 'web' ? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' : undefined

// The width a chart may use, measured once it is laid out
function useWidth() {
  const [width, setWidth] = useState(0)
  const onLayout = (e) => {
    const w = Math.floor(e.nativeEvent.layout.width)
    if (w && w !== width) setWidth(w)
  }
  return [width, onLayout]
}

export function Legend({ items, testID }) {
  return (
    <View style={s.legend} testID={testID}>
      {items.map(it => (
        <View key={it.key ?? it.label} style={s.legendItem} testID={testID ? `${testID}-${it.key}` : undefined}>
          {it.whisker ? <View style={[s.legendWhisker, { borderColor: it.color }]} />
            : it.dashed ? <View style={[s.legendDash, { borderColor: it.color }]} />
              : <View style={[s.legendDot, { backgroundColor: it.color }]} />}
          <Text style={s.legendText}>{it.value != null ? `${it.label} ${it.value}` : it.label}</Text>
        </View>
      ))}
    </View>
  )
}

export const TONE_LEGEND = [
  { key: 'good', label: 'On target', color: TONE_COLOR.good },
  { key: 'near', label: 'Near the threshold', color: TONE_COLOR.near },
  { key: 'bad', label: 'Below it', color: TONE_COLOR.bad },
]

// A line over time: one point per class, coloured by tone, with a dashed threshold line.
// series: { points: [{ key, label, value, text, tone }], max, threshold, thresholdText }
export function LineChart({ series, name, height = 170, compact = false, showTones = true, testID }) {
  const [width, onLayout] = useWidth()
  const pad = { l: 34, r: 22, t: compact ? 12 : 20, b: 24 }
  const pts = series.points
  const max = series.max || 1
  const innerW = Math.max(0, width - pad.l - pad.r)
  const innerH = height - pad.t - pad.b
  const x = i => pad.l + (pts.length <= 1 ? innerW / 2 : (i * innerW) / (pts.length - 1))
  const y = v => pad.t + innerH - (Math.max(0, Math.min(v, max)) / max) * innerH
  const shown = pts.map((p, i) => ({ ...p, cx: x(i) })).filter(p => p.value != null)
  const every = Math.max(1, Math.ceil(pts.length / Math.max(1, Math.floor(innerW / 48))))
  const fmtAxis = v => (max === 100 ? `${Math.round(v)}%` : String(Math.round(v * 100) / 100))
  const summary = `${name}: ${pts.map(p => `${p.label} ${p.text}`).join(', ')}`
    + (series.thresholdText ? `. ${series.thresholdText}` : '')
  return (
    <View onLayout={onLayout} testID={testID} accessible accessibilityRole="image" accessibilityLabel={summary}>
      {width ? (
        <Svg width={width} height={height}>
          {[0, 0.5, 1].map(f => (
            <G key={f}>
              <Line x1={pad.l} x2={width - pad.r} y1={y(max * f)} y2={y(max * f)} stroke={C.gray100} strokeWidth={1} />
              <SvgText x={pad.l - 6} y={y(max * f) + 4} fontSize={10} fontFamily={FONT} fill={C.textHint} textAnchor="end">
                {fmtAxis(max * f)}
              </SvgText>
            </G>
          ))}
          {series.threshold != null ? (
            <Line x1={pad.l} x2={width - pad.r} y1={y(series.threshold)} y2={y(series.threshold)}
              stroke={C.red} strokeWidth={1.5} strokeDasharray="5 4" />
          ) : null}
          {shown.length > 1 ? (
            <Polyline points={shown.map(p => `${p.cx},${y(p.value)}`).join(' ')} fill="none" stroke={C.primary}
              strokeWidth={2} strokeLinejoin="round" />
          ) : null}
          {shown.map(p => (
            <G key={p.key}>
              <Circle cx={p.cx} cy={y(p.value)} r={4.5} fill={TONE_COLOR[p.tone] ?? C.primary} stroke="#fff" strokeWidth={1.5} />
              {!compact && pts.length <= 14 ? (
                <SvgText x={p.cx} y={y(p.value) - 8} fontSize={10} fontFamily={FONT} fontWeight="600" fill={C.text}
                  textAnchor="middle">
                  {p.text}
                </SvgText>
              ) : null}
            </G>
          ))}
          {pts.map((p, i) => (i % every === 0 ? (
            <SvgText key={`x${p.key}`} x={x(i)} y={height - 6} fontSize={10} fontFamily={FONT} fill={C.textSub}
              textAnchor="middle">
              {p.label}
            </SvgText>
          ) : null))}
        </Svg>
      ) : <View style={{ height }} />}
      {compact && series.thresholdText ? (
        <Legend items={[{ key: 'threshold', label: series.thresholdText, color: C.red, dashed: true }]} />
      ) : null}
      {!compact ? (
        <Legend items={[
          { key: 'line', label: name, color: C.primary },
          ...(series.thresholdText ? [{ key: 'threshold', label: series.thresholdText, color: C.red, dashed: true }] : []),
          ...(showTones && series.threshold != null ? TONE_LEGEND : []),
        ]} />
      ) : null}
    </View>
  )
}

// A donut of parts of a whole, with the parts listed beside it.
// segments: [{ key, label, value, tone }]
export function Donut({ segments, center, centerSub, name, size = 120, compact = false, testID }) {
  const stroke = compact ? 14 : 18
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r
  const total = segments.reduce((a, x) => a + x.value, 0)
  let offset = 0
  const arcs = segments.filter(x => x.value > 0).map(x => {
    const len = (x.value / total) * circ
    const arc = { ...x, len, offset }
    offset += len
    return arc
  })
  const summary = `${name}: ${segments.map(x => `${x.label} ${x.value}`).join(', ')}`
  return (
    <View style={[s.donutRow, compact && s.donutCompact]} testID={testID} accessible accessibilityRole="image"
      accessibilityLabel={summary}>
      <View style={{ width: size, height: size }}>
        <Svg width={size} height={size}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={C.gray100} strokeWidth={stroke} fill="none" />
          <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
            {arcs.map(a => (
              <Circle key={a.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={TONE_COLOR[a.tone] ?? C.primary}
                strokeWidth={stroke} strokeDasharray={`${a.len} ${circ - a.len}`} strokeDashoffset={-a.offset} />
            ))}
          </G>
        </Svg>
        <View style={[StyleSheet.absoluteFill, s.donutCenter]} pointerEvents="none">
          <Text style={[s.donutValue, compact && s.donutValueSmall]}>{center}</Text>
          {centerSub ? <Text style={s.donutSub}>{centerSub}</Text> : null}
        </View>
      </View>
      <View style={s.donutLegend}>
        {segments.map(x => (
          <View key={x.key} style={s.legendItem} testID={testID ? `${testID}-${x.key}` : undefined}>
            <View style={[s.legendDot, { backgroundColor: TONE_COLOR[x.tone] ?? C.primary }]} />
            <Text style={s.legendText}>{x.label}</Text>
            <Text style={s.legendValue}>{String(x.value)}</Text>
          </View>
        ))}
      </View>
    </View>
  )
}

// One horizontal bar per item (0–100%), coloured by tone; `low`/`high` draw the range as a whisker.
// bars: [{ key, label, sub, value, text, tone, low?, high? }]
export function HBars({ bars, name, testID, itemTestID, showRange = false }) {
  const [width, onLayout] = useWidth()
  const h = 16
  const summary = `${name}: ${bars.map(b => `${b.label} ${b.text}${showRange && b.low != null ? ` (lowest ${b.low}%, highest ${b.high}%)` : ''}`).join(', ')}`
  const xOf = v => (Math.max(0, Math.min(100, v)) / 100) * width
  return (
    <View testID={testID} accessible accessibilityRole="image" accessibilityLabel={summary}>
      {bars.map(b => (
        <View key={b.key} style={s.hbar} testID={itemTestID}>
          <View style={s.hbarHead}>
            <Text style={s.hbarLabel} numberOfLines={1}>{b.label}</Text>
            <Text style={[s.hbarValue, { color: b.tone === 'none' ? C.textHint : C.text }]}>{b.text}</Text>
          </View>
          <View onLayout={onLayout} style={s.hbarTrackBox}>
            {width ? (
              <Svg width={width} height={h}>
                <Rect x={0} y={3} width={width} height={h - 6} rx={5} fill={C.gray100} />
                {b.value != null ? (
                  <Rect x={0} y={3} width={Math.max(2, xOf(b.value))} height={h - 6} rx={5} fill={TONE_COLOR[b.tone] ?? C.primary} />
                ) : null}
                {showRange && b.low != null && b.high != null ? (
                  <G>
                    <Line x1={xOf(b.low)} x2={xOf(b.high)} y1={h / 2} y2={h / 2} stroke={C.text} strokeWidth={1.5} />
                    <Line x1={xOf(b.low)} x2={xOf(b.low)} y1={1} y2={h - 1} stroke={C.text} strokeWidth={1.5} />
                    <Line x1={xOf(b.high)} x2={xOf(b.high)} y1={1} y2={h - 1} stroke={C.text} strokeWidth={1.5} />
                  </G>
                ) : null}
              </Svg>
            ) : <View style={{ height: h }} />}
          </View>
          {b.sub ? <Text style={s.hbarSub}>{b.sub}</Text> : null}
        </View>
      ))}
      <Legend items={[
        ...TONE_LEGEND,
        ...(showRange ? [{ key: 'range', label: 'Lowest to highest score', color: C.text, whisker: true }] : []),
      ]} />
    </View>
  )
}

const s = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendDash: { width: 16, height: 0, borderTopWidth: 2, borderStyle: 'dashed' },
  legendWhisker: { width: 16, height: 10, borderLeftWidth: 1.5, borderRightWidth: 1.5, borderBottomWidth: 1.5,
    borderTopWidth: 0, transform: [{ scaleY: 0.5 }] },
  legendText: { fontSize: 12, color: C.textSub },
  legendValue: { fontSize: 13, fontWeight: '600', color: C.text, marginLeft: 'auto', paddingLeft: 10 },
  donutRow: { flexDirection: 'row', alignItems: 'center', gap: 18, flexWrap: 'wrap' },
  donutCompact: { gap: 12 },
  donutCenter: { alignItems: 'center', justifyContent: 'center' },
  donutValue: { fontSize: 20, fontWeight: '600', color: C.text },
  donutValueSmall: { fontSize: 16 },
  donutSub: { fontSize: 10, color: C.textSub },
  donutLegend: { flexGrow: 1, flexBasis: 140, gap: 6 },
  hbar: { paddingVertical: 6 },
  hbarHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  hbarLabel: { flex: 1, fontSize: 13, color: C.text },
  hbarValue: { fontSize: 13, fontWeight: '600' },
  hbarTrackBox: { width: '100%' },
  hbarSub: { fontSize: 11, color: C.textHint, marginTop: 2 },
})
