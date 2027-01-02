import { useState } from 'react'
import { View, Text, StyleSheet, Platform } from 'react-native'
import Svg, { Circle, G, Line, Polyline, Text as SvgText } from 'react-native-svg'
import { C } from '../theme'

// SVG text in a browser would otherwise fall back to a serif font
const FONT = Platform.OS === 'web' ? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' : undefined
const TONE = { green: C.green, orange: C.orange, red: C.red, blue: C.primary }
const HEIGHT = 160
const PAD = { l: 36, r: 20, t: 20, b: 22 }

// A line over time. series (services/insights.js): { points: [{ key, label, value, text, tone }], max, percent,
// target, targetText }; the target is a dashed line. Needs two points; with fewer there is no line to show.
export default function LineChart({ series, name, testID }) {
  const [width, setWidth] = useState(0)
  const { points, max, percent, target, targetText } = series
  if (points.length < 2) return null
  const innerW = Math.max(0, width - PAD.l - PAD.r)
  const innerH = HEIGHT - PAD.t - PAD.b
  const x = i => PAD.l + (i * innerW) / (points.length - 1)
  const y = v => PAD.t + innerH - (Math.max(0, Math.min(v, max)) / max) * innerH
  const every = Math.ceil(points.length / Math.max(1, Math.floor(innerW / 46)))
  const last = points.length - 1
  const named = i => (last - i) % every === 0          // counted from the newest, so the newest always has its date
  return (
    <View
      style={s.wrap} testID={testID} accessible accessibilityRole="image"
      accessibilityLabel={`${name}: ${points.map(p => `${p.label} ${p.text}`).join(', ')}${targetText ? `. ${targetText}` : ''}`}
      onLayout={e => setWidth(Math.floor(e.nativeEvent.layout.width))}
    >
      <Text style={s.title}>{name}</Text>
      {width ? (
        <Svg width={width} height={HEIGHT}>
          {[0, 0.5, 1].map(f => (
            <G key={f}>
              <Line x1={PAD.l} x2={width - PAD.r} y1={y(max * f)} y2={y(max * f)} stroke={C.gray100} strokeWidth={1} />
              <SvgText x={PAD.l - 6} y={y(max * f) + 4} fontSize={10} fontFamily={FONT} fill={C.textHint} textAnchor="end">
                {`${max * f}${percent ? '%' : ''}`}
              </SvgText>
            </G>
          ))}
          {target != null ? (
            <Line x1={PAD.l} x2={width - PAD.r} y1={y(target)} y2={y(target)} stroke={C.green} strokeWidth={1.5} strokeDasharray="5 4" />
          ) : null}
          <Polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} fill="none" stroke={C.primary}
            strokeWidth={2} strokeLinejoin="round" />
          {points.map((p, i) => (
            <G key={p.key}>
              <Circle cx={x(i)} cy={y(p.value)} r={points.length > 15 ? 3 : 4.5} fill={TONE[p.tone] ?? C.primary} stroke={C.card} strokeWidth={points.length > 15 ? 1 : 1.5} />
              {named(i) ? (
                <>
                  <SvgText x={x(i)} y={y(p.value) - 9} fontSize={10} fontFamily={FONT} fontWeight="600" fill={C.text} textAnchor="middle">
                    {p.text}
                  </SvgText>
                  <SvgText x={x(i)} y={HEIGHT - 5} fontSize={10} fontFamily={FONT} fill={C.textSub} textAnchor="middle">
                    {p.label}
                  </SvgText>
                </>
              ) : null}
            </G>
          ))}
        </Svg>
      ) : <View style={{ height: HEIGHT }} />}
      {targetText ? (
        <View style={s.legend}>
          <View style={s.dash} />
          <Text style={s.legendText}>{targetText}</Text>
        </View>
      ) : null}
    </View>
  )
}

const s = StyleSheet.create({
  wrap: { marginTop: 14, marginBottom: 8 },
  title: { fontSize: 12, fontWeight: '700', color: C.textSub, marginBottom: 2 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  dash: { width: 16, borderTopWidth: 2, borderStyle: 'dashed', borderColor: C.green },
  legendText: { fontSize: 11, color: C.textSub },
})
