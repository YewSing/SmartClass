import { useState, useEffect, useCallback, useRef } from 'react'
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView, TextInput, ActivityIndicator,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLecturer } from '../context/LecturerContext'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Card, Heading, Muted, Btn, Toggle, Pills, IxSheet, ixStyles } from '../components/InteractionParts'
import { LineChart, Donut, HBars, TONE_COLOR } from '../components/AnalyticsCharts'
import AnalyticsExportSheet from '../components/AnalyticsExportSheet'
import { Dropdown, RangeBar } from '../components/PickerParts'
import * as api from '../services/api'
import {
  studentCells, sortStudents, ruleLabel, shortDate, pct, ratePct, FOLLOW_UPS, NOTE_MAX, followUpBadge,
  followUpBody, replaceAlert, THRESHOLDS, RULES, rulesForm, rulesBody, defaultText,
  makeRange, rangeParams, rangeLabel, SECTIONS,
  toneFor, density, attendanceSeries, participationSeries, oneClassText, attendanceSplit,
  overallAttendance, standingSplit, mostAbsent, quizBars, topicList, quizSeries, newestFirst, kpis, QUIZ_PASS,
} from '../services/analytics'
import { TONES } from '../interactionTheme'
import { C } from '../theme'

// Analytics tab (Module 7): one class's course at a time, over a time range
// (whole semester, a week or month stepped with ‹ ›, or a custom range). Tabs: Overview (KPI cards and one small
// chart per category), Attendance, Participation, Quizzes (FR-703), Students with a drill-down (FR-704), At risk with
// follow-up (FR-712) and Thresholds (FR-709). The top bar's one Export opens a sheet with M3's attendance report
// (FR-309, unchanged) and the analytics as an Excel file (FR-707).

function Row({ title, sub, right, testID, onPress }) {
  const Wrap = onPress ? TouchableOpacity : View
  return (
    <Wrap style={s.row} testID={testID} onPress={onPress} accessibilityRole={onPress ? 'button' : undefined}>
      <View style={s.flex1}>
        <Text style={s.rowTitle} numberOfLines={2}>{title}</Text>
        {sub ? <Text style={s.rowSub}>{sub}</Text> : null}
      </View>
      {right ?? null}
    </Wrap>
  )
}

function LoadFailed({ message, onRetry, testID }) {
  return (
    <Card style={s.errorCard} testID={testID}>
      <Ionicons name="cloud-offline-outline" size={18} color={C.redDk} />
      <Text style={[s.flex1, s.errorText]}>{message || "Couldn't load the analytics."}</Text>
      <Btn label="Retry" onPress={onRetry} testID={`${testID}-retry`} />
    </Card>
  )
}

const toneText = (tone) => ({ color: tone === 'bad' ? C.redDk : tone === 'near' ? C.orangeDk : tone === 'good' ? C.greenDk : C.text })

// A chart with too little data: one class is a figure with a sentence, none is a short empty state
function Sparse({ points, kind, range, onWhole, testID, children }) {
  const state = density(points)
  if (state === 'many') return children
  if (state === 'one') {
    const p = points.find(x => x.value != null)
    return (
      <View style={s.one} testID={`${testID}-one`}>
        <Text style={[s.oneFigure, toneText(p.tone)]}>{p.text}</Text>
        <Text style={s.oneText}>{oneClassText(kind, p)}</Text>
      </View>
    )
  }
  return <Empty range={range} onWhole={onWhole} testID={`${testID}-empty`}
    what={points.length ? 'Nothing counted in the finished classes' : 'No finished classes'} />
}

function Empty({ range, onWhole, testID, what }) {
  const whole = range.kind === 'semester'
  return (
    <View style={s.empty} testID={testID}>
      <Muted>{`${what} ${whole ? 'yet' : `in ${rangeLabel(range)}`}.`}</Muted>
      {!whole ? <Btn label="Show whole semester" kind="link" onPress={onWhole} testID="analytics-show-semester" /> : null}
    </View>
  )
}

// ─── Overview ────────────────────────────────────────────────────────────────

function Kpi({ k, onOpen }) {
  const red = k.key === 'at-risk' && k.tone === 'bad'
  return (
    <TouchableOpacity style={[s.kpi, red && s.kpiRed]} onPress={() => onOpen(k.tab)} testID={`analytics-kpi-${k.key}`}
      accessibilityRole="button" accessibilityLabel={`${k.label}: ${k.value}${k.sub ? `, ${k.sub}` : ''}`}>
      <Text style={[s.kpiValue, red ? s.kpiValueRed : k.key !== 'at-risk' && k.tone ? toneText(k.tone) : null]}
        testID={`analytics-stat-${k.key}`}>{k.value}</Text>
      <Text style={[s.kpiLabel, red && s.kpiLabelRed]}>{k.label}</Text>
      {k.sub ? <Text style={[s.kpiSub, red && s.kpiLabelRed]}>{k.sub}</Text> : null}
    </TouchableOpacity>
  )
}

function MiniCard({ title, tab, onOpen, children }) {
  return (
    <TouchableOpacity style={s.mini} onPress={() => onOpen(tab)} testID={`analytics-card-${tab}`} accessibilityRole="button"
      accessibilityLabel={`${title}: open the ${title} tab`}>
      <View style={s.miniHead}>
        <Text style={s.miniTitle}>{title}</Text>
        <Ionicons name="chevron-forward" size={14} color={C.textHint} />
      </View>
      {children}
    </TouchableOpacity>
  )
}

function Overview({ d, riskCount, openIds, rules, range, onWhole, onOpen }) {
  const minAtt = rules?.min_attendance ?? null
  const cards = kpis(d, riskCount, minAtt)
  const att = attendanceSeries(d.attendance_trend, minAtt)
  const part = participationSeries(d.participation_trend, rules?.participation_drop ?? null)
  const quizzes = quizBars(d.graded_quizzes)
  const nothing = !d.attendance_trend.length && !d.graded_quizzes.length && !d.games.length
  return (
    <>
      <View style={s.kpis}>
        {cards.map(k => <Kpi key={k.key} k={k} onOpen={onOpen} />)}
      </View>
      {nothing ? (
        <Card testID="analytics-empty">
          <Empty range={range} onWhole={onWhole} testID="analytics-empty-state" what="No classes or quizzes" />
        </Card>
      ) : (
        <View style={s.minis}>
          <MiniCard title="Attendance" tab="attendance" onOpen={onOpen}>
            <Sparse points={att.points} kind="attendance" range={range} onWhole={onWhole} testID="analytics-mini-att">
              <LineChart series={att} name="Attendance rate by class" height={120} compact />
            </Sparse>
          </MiniCard>
          <MiniCard title="Participation" tab="participation" onOpen={onOpen}>
            <Sparse points={part.points} kind="participation" range={range} onWhole={onWhole} testID="analytics-mini-part">
              <LineChart series={part} name="Participation per student by class" height={120} compact />
            </Sparse>
          </MiniCard>
          <MiniCard title="Quizzes" tab="quizzes" onOpen={onOpen}>
            {quizzes.length ? <HBars bars={quizzes.slice(-3)} name="Latest graded quiz averages" />
              : <Muted>{d.games.length ? `${d.games.length} live game${d.games.length > 1 ? 's' : ''}, no graded quiz.` : 'No graded quizzes.'}</Muted>}
          </MiniCard>
          <MiniCard title="Students" tab="students" onOpen={onOpen}>
            <Donut segments={standingSplit(d.students, openIds, minAtt)} center={String(d.student_count)}
              centerSub="students" name="Students by standing" size={96} compact testID="analytics-standing" />
          </MiniCard>
        </View>
      )}
    </>
  )
}

// ─── Attendance ──────────────────────────────────────────────────────────────

function Attendance({ d, rules, range, onWhole, onOpenStudent }) {
  const minAtt = rules?.min_attendance ?? null
  const series = attendanceSeries(d.attendance_trend, minAtt)
  const split = attendanceSplit(d.attendance_trend)
  const overall = overallAttendance(d.attendance_trend)
  const absent = mostAbsent(d.students)
  if (!d.attendance_trend.length) {
    return <Card><Empty range={range} onWhole={onWhole} testID="analytics-att-empty" what="No finished classes" /></Card>
  }
  return (
    <>
      <Card>
        <Heading>Attendance rate by class</Heading>
        <Sparse points={series.points} kind="attendance" range={range} onWhole={onWhole} testID="analytics-att">
          <LineChart series={series} name="Attendance rate" testID="analytics-att-chart" />
        </Sparse>
      </Card>
      <Card>
        <Heading>Attendance breakdown</Heading>
        <Donut segments={split} center={pct(overall)} centerSub="attended" name="Attendance marks" testID="analytics-att-split" />
      </Card>
      <Card>
        <Heading>Most absences</Heading>
        {absent.length ? absent.map(st => (
          <Row key={st.student_id} testID="analytics-absent-student" title={st.name} onPress={() => onOpenStudent(st)}
            sub={`${st.matric_no}${st.consecutive_absences > 1 ? ` · last ${st.consecutive_absences} in a row` : ''}`}
            right={<Text style={[s.figure, toneText(st.attendance_enough_data ? toneFor(st.attendance_rate, minAtt) : 'none')]}>
              {`${st.absences} absent`}</Text>} />
        )) : <Muted testID="analytics-absent-none">No absences in this period.</Muted>}
      </Card>
    </>
  )
}

// ─── Participation ───────────────────────────────────────────────────────────

// One class and how much of it took part, as a bar
function QuietClass({ x }) {
  const share = x.expected ? Math.min(1, x.participants / x.expected) : 0
  return (
    <View style={s.quiet} testID="analytics-low-session">
      <View style={s.quietHead}>
        <Text style={s.rowTitle}>{shortDate(x.date)}</Text>
        <Text style={[s.quietCount, !x.participants && { color: C.redDk }]}>
          {x.participants ? `${x.participants} of ${x.expected} took part` : 'No one took part'}
        </Text>
      </View>
      {x.participants ? (
        <View style={s.quietTrack}><View style={[s.quietFill, { width: `${Math.round(share * 100)}%` }]} /></View>
      ) : null}
    </View>
  )
}

function CountChip({ n, one, many, tone }) {
  if (!n) return null
  const t = TONES[tone]
  return (
    <View style={[s.countChip, { backgroundColor: t.lt, borderColor: t.bd }]}>
      <Text style={[s.countChipText, { color: t.dk }]}>{`${n} ${n === 1 ? one : many}`}</Text>
    </View>
  )
}

function Total({ n, label, tone, testID }) {
  const t = TONES[tone]
  return (
    <View style={[s.total, { backgroundColor: t.lt, borderColor: t.bd }]}>
      <Text style={[s.totalLabel, { color: t.dk }]} testID={testID}><Text style={s.totalValue}>{n}</Text>{` ${label}`}</Text>
    </View>
  )
}

function Participation({ d, rules, range, onWhole }) {
  const series = participationSeries(d.participation_trend, rules?.participation_drop ?? null)
  if (!d.participation_trend.length) {
    return <Card><Empty range={range} onWhole={onWhole} testID="analytics-part-empty" what="No finished classes" /></Card>
  }
  const totals = d.participation_trend.reduce((a, x) => ({ q: a.q + x.questions, c: a.c + x.confusion }), { q: 0, c: 0 })
  const asked = d.participation_trend.filter(x => x.questions || x.confusion)
  return (
    <>
      <Card>
        <Heading>Engagement per class</Heading>
        <Sparse points={series.points} kind="participation" range={range} onWhole={onWhole} testID="analytics-part">
          <LineChart series={series} name="Participation per student" testID="analytics-part-chart" />
        </Sparse>
      </Card>
      {d.lowest_engagement_sessions?.length ? (
        <Card>
          <Heading>Quietest classes</Heading>
          {d.lowest_engagement_sessions.map(x => (
            <QuietClass key={x.session_id} x={x} />
          ))}
        </Card>
      ) : null}
      <Card>
        <Heading>{`Questions and "I don't understand"`}</Heading>
        <View style={s.totals}>
          <Total n={totals.q} label={totals.q === 1 ? 'question' : 'questions'} tone="teal" testID="analytics-part-questions" />
          <Total n={totals.c} label={`"I don't understand"`} tone="red" testID="analytics-part-confusion" />
        </View>
        <Folded list={asked} noun="classes" testID="analytics-part-sessions" render={x => (
          <View key={x.session_id} style={s.askedRow} testID="analytics-part-session">
            <Text style={[s.rowTitle, s.askedDate]}>{shortDate(x.date)}</Text>
            <View style={s.askedChips}>
              <CountChip n={x.questions} one="question" many="questions" tone="teal" />
              <CountChip n={x.confusion} one="confused" many="confused" tone="red" />
            </View>
          </View>
        )} />
      </Card>
    </>
  )
}

// ─── Quizzes ─────────────────────────────────────────────────────────────────

function Quizzes({ d, range, onWhole }) {
  const graded = quizBars(d.graded_quizzes)
  const games = d.games.map(g => ({ key: String(g.quiz_id), label: g.title, value: g.correct_rate == null ? null : g.correct_rate * 100,
    text: ratePct(g.correct_rate), tone: toneFor(g.correct_rate == null ? null : g.correct_rate * 100, QUIZ_PASS),
    sub: `${shortDate(g.date)} · ${g.players} played · ${g.questions_asked} question${g.questions_asked === 1 ? '' : 's'}` }))
  const gradedTopics = topicList(d.topics, 'graded')
  const gameTopics = topicList(d.topics, 'game')
  const gradedTrend = quizSeries(d.graded_quizzes, 'graded')
  const gameTrend = quizSeries(d.games, 'game')
  if (!graded.length && !games.length) {
    return <Card><Empty range={range} onWhole={onWhole} testID="analytics-quiz-none" what="No quizzes or games" /></Card>
  }
  return (
    <>
      {gradedTrend.points.length > 1 || gameTrend.points.length > 1 ? (
        <Card>
          <Heading>Results over time</Heading>
          {gradedTrend.points.length > 1 ? (
            <>
              <Text style={s.subhead}>Graded quizzes: class average</Text>
              <LineChart series={gradedTrend} name="Graded quiz averages over time" testID="analytics-quiz-trend" />
            </>
          ) : null}
          {gameTrend.points.length > 1 ? (
            <>
              <Text style={s.subhead}>Live games: right answers</Text>
              <LineChart series={gameTrend} name="Live game right answers over time" testID="analytics-game-trend" />
            </>
          ) : null}
        </Card>
      ) : null}
      <Card>
        <Heading>Graded quizzes</Heading>
        {graded.length ? (
          <FoldedBars bars={graded.map((b, i) => ({ ...b, sub: `${b.sub} · ${d.graded_quizzes[i].takers} took it · lowest ${pct(b.low)}, highest ${pct(b.high)}` }))}
            name="Graded quiz averages" showRange itemTestID="analytics-quiz" testID="analytics-quiz-chart" noun="quizzes" />
        ) : <Muted testID="analytics-quiz-empty">No graded quizzes in this period.</Muted>}
      </Card>
      <Card>
        <Heading>Live games</Heading>
        {games.length ? <FoldedBars bars={games} name="Live game right answers" itemTestID="analytics-game"
          testID="analytics-game-chart" noun="games" />
          : <Muted>No live games in this period.</Muted>}
      </Card>
      <Card>
        <Heading>Weakest topics</Heading>
        <Text style={s.subhead}>Graded quizzes</Text>
        <TopicBars list={gradedTopics} name="Graded topic mastery, weakest first" itemTestID="analytics-topic"
          empty="Not enough answers yet." testID="analytics-topics" />
        {gameTopics.all.length ? (
          <>
            <Text style={s.subhead}>Live games</Text>
            <TopicBars list={gameTopics} name="Game topic mastery, weakest first" itemTestID="analytics-game-topic"
              testID="analytics-game-topics" />
          </>
        ) : null}
      </Card>
    </>
  )
}

// The newest rows of a long list (oldest first in the data), with "Show all" for the rest
function Folded({ list, render, testID, noun }) {
  const [all, setAll] = useState(false)
  const { items, more } = newestFirst(list, undefined, all)
  return (
    <View testID={testID}>
      {items.map(render)}
      {more ? <Btn kind="link" label={all ? 'Show the newest 5' : `Show all ${list.length} ${noun}`}
        onPress={() => setAll(v => !v)} testID={`${testID}-all`} /> : null}
    </View>
  )
}

// Bars of the newest five quizzes or games (newest first), with "Show all" for the rest
function FoldedBars({ bars, noun, testID, ...rest }) {
  const [all, setAll] = useState(false)
  const { items, more } = newestFirst(bars, undefined, all)
  return (
    <View>
      <HBars bars={items} testID={testID} {...rest} />
      {more ? <Btn kind="link" label={all ? 'Show the newest 5' : `Show all ${bars.length} ${noun}`}
        onPress={() => setAll(v => !v)} testID={`${testID}-all`} /> : null}
    </View>
  )
}

// The weakest topics with enough answers; "Show all" opens the rest
function TopicBars({ list, name, itemTestID, empty, testID }) {
  const [all, setAll] = useState(false)
  return (
    <View testID={testID}>
      {list.shown.length ? <HBars bars={all ? list.all : list.shown} name={name} itemTestID={itemTestID} />
        : <Muted>{empty}</Muted>}
      {list.more ? (
        <Btn kind="link" label={all ? 'Show the weakest 5' : `Show all ${list.all.length} topics`}
          onPress={() => setAll(v => !v)} testID={`${testID}-all`} />
      ) : null}
    </View>
  )
}

// ─── Students ────────────────────────────────────────────────────────────────

function Students({ d, rules, onOpen }) {
  const rows = sortStudents(d.students)
  if (!rows.length) return <Card><Muted>No students enrolled.</Muted></Card>
  const minAtt = rules?.min_attendance ?? null
  return (
    <Card>
      <Heading>{`${rows.length} students`}</Heading>
      {rows.map(st => {
        const cells = studentCells(st)
        const attTone = st.attendance_enough_data ? toneFor(st.attendance_rate, minAtt) : 'none'
        return (
          <TouchableOpacity key={st.student_id} style={s.student} onPress={() => onOpen(st)} testID="analytics-student"
            accessibilityRole="button">
            <View style={s.studentHead}>
              <View style={s.flex1}>
                <Text style={s.rowTitle}>{st.name}</Text>
                <Text style={s.rowSub}>{st.matric_no}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={C.gray400} />
            </View>
            {st.at_risk.length ? (
              <View style={s.rules}>
                {st.at_risk.map(r => <Badge key={r} variant="red" dot testID="analytics-student-rule">{ruleLabel(r)}</Badge>)}
              </View>
            ) : null}
            <View style={s.cells}>
              <Cell label="Attendance" value={cells.attendance} tone={attTone} testID="analytics-student-attendance" />
              <Cell label="Participation" value={cells.participation} />
              <Cell label="Graded quizzes" value={cells.graded} />
              <Cell label="Games" value={cells.games} />
            </View>
          </TouchableOpacity>
        )
      })}
    </Card>
  )
}

function Cell({ label, value, tone, testID }) {
  return (
    <View style={s.cell}>
      <Text style={s.cellLabel}>{label}</Text>
      <Text style={[s.cellValue, value === 'Not enough data' ? s.cellNoData : tone ? toneText(tone) : null]} testID={testID}>{value}</Text>
    </View>
  )
}

// ─── At risk ─────────────────────────────────────────────────────────────────

function AtRisk({ list, count, history, onHistory, onFollowUp, onOpen }) {
  return (
    <>
      <Card style={[s.riskHead, count ? s.riskHeadRed : null]} testID="analytics-risk-count">
        <Text style={[s.riskCount, count ? s.riskCountRed : null]}>{count == null ? '…' : String(count)}</Text>
        <Text style={[s.flex1, s.riskMeaning]}>
          {'students with open alerts'}
        </Text>
      </Card>
      <View style={s.actionsRow}>
        <Toggle label="Show cleared and dismissed" value={history} onChange={onHistory} testID="analytics-risk-history" />
      </View>
      {!list ? <Card><ActivityIndicator color={C.primary} /></Card>
        : !list.students.length ? (
          <Card testID="analytics-risk-empty">
            <Muted>{history ? 'No alerts in this course yet.' : 'No students are at risk right now.'}</Muted>
          </Card>
        ) : list.students.map(st => (
          <Card key={st.student_id} testID="analytics-risk-student">
            <TouchableOpacity style={[s.studentHead, s.riskName]} onPress={() => onOpen(st)} accessibilityRole="button">
              <View style={s.flex1}>
                <Text style={s.rowTitle}>{st.name}</Text>
                <Text style={s.rowSub}>{st.matric_no}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={C.textHint} />
            </TouchableOpacity>
            {st.alerts.map(a => {
              const badge = followUpBadge(a)
              return (
                <View key={a.id} style={s.alert} testID="analytics-alert">
                  <View style={s.alertHead}>
                    <Text style={[s.flex1, s.alertRule]}>{a.rule_label}</Text>
                    <Badge variant={badge.variant} testID="analytics-alert-status">{badge.label}</Badge>
                  </View>
                  <Text style={s.alertDetail} testID="analytics-alert-detail">{a.detail}</Text>
                  <Text style={s.rowSub}>
                    {`Since ${shortDate(a.raised_at)}`}{a.cleared_at ? ` · cleared ${shortDate(a.cleared_at)}` : ''}
                  </Text>
                  {a.follow_up ? (
                    <Text style={s.followNote} testID="analytics-alert-note">
                      {`${followUpBadge({ ...a, state: 'active' }).label} by ${a.follow_up_by_name ?? 'a lecturer'}`}
                      {a.follow_up_at ? ` on ${shortDate(a.follow_up_at)}` : ''}{a.follow_up_note ? `: ${a.follow_up_note}` : ''}
                    </Text>
                  ) : null}
                  {a.state === 'active' ? (
                    <View style={s.actionsRow}>
                      <Btn label="Follow up" icon="create-outline" kind="soft" onPress={() => onFollowUp(st, a)}
                        testID="analytics-alert-follow" />
                    </View>
                  ) : null}
                </View>
              )
            })}
          </Card>
        ))}
    </>
  )
}

function FollowUpSheet({ target, onClose, onSave }) {
  const [status, setStatus] = useState(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (target) {
      setStatus(target.alert.follow_up ?? null)
      setNote(target.alert.follow_up_note ?? '')
      setError(null)
    }
  }, [target])

  const save = async () => {
    const { body, error: e } = followUpBody(status, note)
    if (e) { setError(e); return }
    setBusy(true)
    try {
      await onSave(body)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <IxSheet visible={!!target} title="Follow up" onClose={onClose} testID="analytics-follow-sheet">
      {target ? (
        <View style={s.sheetBody}>
          <Text style={ixStyles.title}>{target.student.name}</Text>
          <Text style={s.rowSub}>{`${target.alert.rule_label}: ${target.alert.detail}`}</Text>
          <View style={ixStyles.wrap}>
            {FOLLOW_UPS.map(f => (
              <TouchableOpacity key={f.value} onPress={() => setStatus(f.value)} testID={`analytics-follow-${f.value}`}
                style={[s.choice, status === f.value && s.choiceOn]} accessibilityRole="radio"
                accessibilityState={{ selected: status === f.value }}>
                <Text style={[s.choiceText, status === f.value && s.choiceTextOn]}>{f.action}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={ixStyles.label}>Note (optional)</Text>
          <TextInput value={note} onChangeText={setNote} multiline maxLength={NOTE_MAX + 1}
            placeholder="What was done or agreed" style={[ixStyles.input, s.noteInput]} testID="analytics-follow-note" />
          {error ? <Text style={ixStyles.formError} testID="analytics-follow-error">{error}</Text> : null}
          <Btn label="Save" kind="primary" wide onPress={save} busy={busy} testID="analytics-follow-save" />
        </View>
      ) : null}
    </IxSheet>
  )
}

// ─── Thresholds ──────────────────────────────────────────────────────────────

function Thresholds({ occId, settings, loadError, onRetry, onSaved, showToast }) {
  const [form, setForm] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setForm(settings ? rulesForm(settings) : null); setError(null) }, [settings])

  if (loadError) return <LoadFailed message={loadError} onRetry={onRetry} testID="analytics-rules-error" />
  if (!settings || !form) return <Card><ActivityIndicator color={C.primary} /></Card>

  const setValue = (field, v) => { setForm(f => ({ ...f, values: { ...f.values, [field]: v } })); setError(null) }
  const setOn = (rule, v) => { setForm(f => ({ ...f, enabled: { ...f.enabled, [rule]: v } })); setError(null) }
  const save = async () => {
    const { body, error: e } = rulesBody(form, settings)
    if (e) { setError(e); return }
    if (!body) { showToast?.('Nothing changed.', 'info'); return }
    setBusy(true)
    try {
      onSaved(await api.saveRiskRules(occId, body))   // the class view applies them at once; alerts at the next check
      showToast?.('Thresholds saved. The at-risk list follows within a minute; open it again to see the change.', 'success')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <Heading>At-risk rules</Heading>
      {RULES.map(rule => (
        <View key={rule} style={s.rule} testID="analytics-rule">
          <View style={s.ruleHead}>
            <Text style={[s.flex1, s.rowTitle]}>{ruleLabel(rule)}</Text>
            <Toggle label="On" value={!!form.enabled[rule]} onChange={v => setOn(rule, v)} testID={`analytics-rule-${rule}`} />
          </View>
          {THRESHOLDS.filter(t => t.rule === rule).map(t => (
            <View key={t.field} style={s.threshold}>
              <Text style={[s.flex1, s.thresholdLabel]}>{t.label}</Text>
              <TextInput value={form.values[t.field]} onChangeText={v => setValue(t.field, v)} inputMode="decimal"
                keyboardType="decimal-pad" style={[ixStyles.input, s.numberInput]} testID={`analytics-threshold-${t.field}`}
                accessibilityLabel={t.label} />
              <Text style={s.unit}>{t.unit}</Text>
              <Text style={s.defaultText}>{defaultText(t, settings)}</Text>
            </View>
          ))}
        </View>
      ))}
      {error ? <Text style={ixStyles.formError} testID="analytics-rules-form-error">{error}</Text> : null}
      <Btn label="Save thresholds" kind="primary" wide onPress={save} busy={busy} testID="analytics-rules-save" />
    </Card>
  )
}

// ─── Screen ──────────────────────────────────────────────────────────────────

export default function AnalyticsHome({ navigation, route }) {
  const { state, loadAllClasses, showToast } = useLecturer()
  const { allClasses } = state
  const [occId, setOccId] = useState(null)
  const [range, setRange] = useState(() => makeRange('semester'))
  const [section, setSection] = useState('overview')
  const [report, setReport] = useState(null)   // { sessions, students }: M3's attendance report, for Export
  const [dash, setDash] = useState(null)
  const [dashError, setDashError] = useState(null)
  const [open, setOpen] = useState(null)        // the working at-risk list: active alerts not dismissed
  const [historyList, setHistoryList] = useState(null)
  const [history, setHistory] = useState(false)
  const [rules, setRules] = useState(null)
  const [rulesError, setRulesError] = useState(null)
  const [following, setFollowing] = useState(null)   // { student, alert }
  const [exportOpen, setExportOpen] = useState(false)   // the Export sheet
  const pending = useRef(null)                        // a notification's course, until the classes are loaded

  useEffect(() => { if (!allClasses.length) loadAllClasses() }, [])

  // An at-risk notification opens its course's at-risk list
  useEffect(() => {
    const p = route?.params
    if (p?.courseId) {
      pending.current = p.courseId
      if (p.section) setSection(p.section)
      navigation.setParams({ courseId: undefined, section: undefined })
    }
  }, [route?.params?.courseId])
  useEffect(() => {
    if (!allClasses.length) return
    const wanted = pending.current && allClasses.find(c => c.course_id === pending.current)
    pending.current = null
    if (wanted) setOccId(wanted.id)
    else if (!occId) setOccId(allClasses[0].id)
  }, [allClasses, route?.params?.courseId])

  const params = rangeParams(range)
  const paramsKey = JSON.stringify(params)

  // Each load numbers its request; an answer to an older one (another class or range) is dropped
  const seq = useRef({ dash: 0, report: 0, open: 0, history: 0, rules: 0 })
  const latest = (kind) => {
    const n = ++seq.current[kind]
    return () => n === seq.current[kind]
  }

  const loadDash = useCallback(async () => {
    if (!occId) return
    const current = latest('dash')
    setDash(null)
    setDashError(null)
    try {
      const d = await api.getClassAnalytics(occId, JSON.parse(paramsKey))
      if (current()) setDash(d)
    } catch (e) { if (current()) setDashError(e.message) }
  }, [occId, paramsKey])
  useEffect(() => { loadDash() }, [loadDash])

  const loadReport = useCallback(async () => {
    if (!occId) return
    const current = latest('report')
    setReport(null)
    try {
      const r = await api.getClassAttendanceReport(occId, JSON.parse(paramsKey))
      if (current()) setReport({ sessions: r.sessions.length, students: r.students.length })
    } catch (e) { if (current()) showToast?.(e.message, 'error') }
  }, [occId, paramsKey, showToast])
  useEffect(() => { loadReport() }, [loadReport])

  const loadOpen = useCallback(async () => {
    if (!occId) return
    const current = latest('open')
    try {
      const l = await api.getRiskAlerts(occId)
      if (current()) setOpen(l)
    } catch (e) { if (current()) showToast?.(e.message, 'error') }
  }, [occId, showToast])
  useEffect(() => { setOpen(null); loadOpen() }, [loadOpen])

  const loadHistory = useCallback(async () => {
    if (!occId || !history) return
    const current = latest('history')
    setHistoryList(null)
    try {
      const l = await api.getRiskAlerts(occId, { state: 'all', includeDismissed: true })
      if (current()) setHistoryList(l)
    } catch (e) { if (current()) showToast?.(e.message, 'error') }
  }, [occId, history, showToast])
  useEffect(() => { loadHistory() }, [loadHistory])

  const loadRules = useCallback(async () => {
    if (!occId) return
    const current = latest('rules')
    setRules(null)
    setRulesError(null)
    try {
      const r = await api.getRiskRules(occId)
      if (current()) setRules(r)
    } catch (e) { if (current()) setRulesError(e.message) }
  }, [occId])
  useEffect(() => { loadRules() }, [loadRules])

  // Opening the at-risk list reads it again: the background evaluation may have changed it
  useEffect(() => { if (section === 'risk') { loadOpen(); loadHistory() } }, [section])
  const onRulesSaved = (r) => { setRules(r); loadDash(); loadOpen() }

  const cls = allClasses.find(c => c.id === occId)
  // One Export: a sheet with M3's attendance report and the analytics categories (one Excel file)
  const attendanceExport = occId && report ? {
    scope: 'occurrence',
    id: occId,
    filename: `attendance_report_${cls?.code ?? 'report'}_${new Date().getFullYear()}.csv`,
    dateParams: params,
    subtitle: `${cls?.code ?? ''} · ${rangeLabel(range)}`,
    sessionCount: report.sessions,
    studentCount: report.students,
  } : null
  // The sheet opens once a class is chosen; only its attendance "Export CSV" waits for M3's report
  const onExport = () => { if (occId) setExportOpen(true) }
  // plan: exportPlan() of the ticked categories
  const downloadAnalytics = async (plan) => {
    try {
      const message = await api.exportAnalyticsXlsx(occId, plan.filename, params, plan.sections)
      if (message) showToast?.(message, 'success')
    } catch (e) {
      showToast?.(e.message ?? 'Export failed', 'error')
    }
  }
  const openStudent = (st) => navigation.navigate('AnalyticsStudent', {
    occId, studentId: st.student_id, name: st.name, code: cls?.code, range, minAttendance: rules?.min_attendance ?? null,
  })
  const saveFollowUp = async (body) => {
    const updated = await api.followUpAlert(occId, following.alert.id, body)
    setFollowing(null)
    if (updated.follow_up === 'dismissed') loadOpen()     // leaves the working list
    else setOpen(l => replaceAlert(l, updated))
    setHistoryList(l => replaceAlert(l, updated))
    showToast?.('Follow-up saved.', 'success')
  }

  const riskCount = open?.student_count ?? null
  const pills = SECTIONS.map(x => ({
    ...x, count: x.key === 'risk' ? riskCount ?? '…' : x.key === 'students' ? dash?.student_count ?? '' : '',
  }))
  const toWhole = () => setRange(makeRange('semester'))

  const body = () => {
    if (!allClasses.length) return <Card><Muted>No classes yet.</Muted></Card>
    if (section === 'settings') {
      return occId ? <Thresholds occId={occId} settings={rules} loadError={rulesError} onRetry={loadRules}
        onSaved={onRulesSaved} showToast={showToast} /> : null
    }
    if (section === 'risk') {
      return <AtRisk list={history ? historyList : open} count={riskCount} history={history} onHistory={setHistory}
        onOpen={openStudent} onFollowUp={(student, alert) => setFollowing({ student, alert })} />
    }
    if (dashError) return <LoadFailed message={dashError} onRetry={loadDash} testID="analytics-error" />
    if (!dash) return <Card testID="analytics-loading"><ActivityIndicator color={C.primary} /></Card>
    if (section === 'attendance') return <Attendance d={dash} rules={rules} range={range} onWhole={toWhole} onOpenStudent={openStudent} />
    if (section === 'participation') return <Participation d={dash} rules={rules} range={range} onWhole={toWhole} />
    if (section === 'quizzes') return <Quizzes d={dash} range={range} onWhole={toWhole} />
    if (section === 'students') return <Students d={dash} rules={rules} onOpen={openStudent} />
    return <Overview d={dash} riskCount={riskCount} openIds={(open?.students ?? []).map(x => x.student_id)}
      rules={rules} range={range} onWhole={toWhole} onOpen={setSection} />
  }

  return (
    <View style={s.screen}>
      <Topbar
        title="Analytics"
        right={
          <TouchableOpacity style={[s.exportTouch, !occId && s.disabled]} onPress={onExport}
            testID="analytics-attendance-export" accessibilityRole="button"
            accessibilityLabel="Export the attendance report or analytics categories">
            <View style={s.exportBtn}>
              <Ionicons name="download-outline" size={14} color="#fff" />
              <Text style={s.exportBtnText}>Export</Text>
            </View>
          </TouchableOpacity>
        }
      />
      <ScrollView style={s.flex1} contentContainerStyle={s.content}>
        <View style={s.pickerRow}>
          <View style={s.classPick}>
            <Dropdown value={occId} testID="analytics-class"
              items={allClasses.map(c => ({ label: `${c.code} — ${c.name}${c.label ? ` (${c.label})` : ''}`, value: c.id }))}
              onChange={setOccId} />
          </View>
          <RangeBar range={range} onChange={setRange} />
        </View>
        <Pills items={pills} value={section} onChange={setSection} testIDPrefix="analytics-tab" />
        {body()}
      </ScrollView>
      <FollowUpSheet target={following} onClose={() => setFollowing(null)} onSave={saveFollowUp} />
      <AnalyticsExportSheet visible={exportOpen} onClose={() => setExportOpen(false)} attendance={attendanceExport}
        tabKey={section} code={cls?.code} params={params} rangeText={rangeLabel(range)} onDownload={downloadAnalytics} />
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  flex1: { flex: 1 },
  content: { padding: 16, gap: 4, paddingBottom: 32 },
  exportTouch: { minHeight: 48, justifyContent: 'center' },
  exportBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: C.primary, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8,
  },
  disabled: { opacity: 0.4 },
  exportBtnText: { fontSize: 13, fontWeight: '600', color: '#fff' },
  pickerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  classPick: { flexGrow: 1, flexBasis: 260, flexDirection: 'row' },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  kpi: {
    flexGrow: 1, flexBasis: 120, backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 12,
  },
  kpiRed: { backgroundColor: C.redLt, borderColor: '#FECACA' },
  kpiValue: { fontSize: 22, fontWeight: '600', color: C.text },
  kpiValueRed: { color: C.redDk },
  kpiLabel: { fontSize: 12, fontWeight: '500', color: C.textSub, marginTop: 2 },
  kpiLabelRed: { color: C.redDk },
  kpiSub: { fontSize: 12, color: C.textSub },
  minis: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  mini: {
    flexGrow: 1, flexBasis: 280, backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12,
    padding: 16, gap: 8,
  },
  miniHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  miniTitle: { fontSize: 15, fontWeight: '600', color: C.text },
  one: { paddingVertical: 10, gap: 4 },
  oneFigure: { fontSize: 26, fontWeight: '600' },
  oneText: { fontSize: 13, color: C.textSub },
  empty: { paddingVertical: 6, gap: 4, alignItems: 'flex-start' },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9,
    borderTopWidth: 1, borderTopColor: C.gray100,
  },
  rowTitle: { fontSize: 14, fontWeight: '500', color: C.text },
  rowSub: { fontSize: 12, color: C.textSub, marginTop: 2 },
  figure: { fontSize: 14, fontWeight: '600', color: C.text },
  quiet: { paddingVertical: 9, gap: 6, borderTopWidth: 1, borderTopColor: C.gray100 },
  quietHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  quietCount: { fontSize: 13, fontWeight: '600', color: C.textSub },
  quietTrack: { height: 8, borderRadius: 4, backgroundColor: C.gray100, overflow: 'hidden' },
  quietFill: { height: 8, borderRadius: 4, backgroundColor: C.orange },
  totals: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4, marginBottom: 8 },
  total: { flexGrow: 1, flexBasis: 130, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  totalLabel: { fontSize: 13, fontWeight: '600' },
  totalValue: { fontSize: 22, fontWeight: '800' },
  askedRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 8,
    borderTopWidth: 1, borderTopColor: C.gray100,
  },
  askedDate: { width: 64 },
  askedChips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 },
  countChip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1 },
  countChipText: { fontSize: 12, fontWeight: '500' },
  subhead: { fontSize: 13, fontWeight: '500', color: C.textSub, marginTop: 8 },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8, marginBottom: 4 },
  errorCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.redLt, borderColor: C.redLt },
  errorText: { fontSize: 13, color: C.redDk },
  student: { paddingVertical: 14, borderTopWidth: 1, borderTopColor: C.gray100, gap: 8 },
  studentHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rules: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  cells: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { flexGrow: 1, flexBasis: '22%', minWidth: 120 },
  cellLabel: { fontSize: 12, color: C.textSub },
  cellValue: { fontSize: 13, fontWeight: '600', color: C.text },
  cellNoData: { fontWeight: '400', color: C.textHint },
  riskName: { minHeight: 48 },
  riskHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  riskHeadRed: { backgroundColor: C.redLt, borderColor: '#FECACA' },
  riskCount: { fontSize: 24, fontWeight: '600', color: TONE_COLOR.good },
  riskCountRed: { color: C.redDk },
  riskMeaning: { fontSize: 14, color: C.text },
  alert: { borderTopWidth: 1, borderTopColor: C.gray100, paddingTop: 10, marginTop: 10, gap: 3 },
  alertHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  alertRule: { fontSize: 14, fontWeight: '600', color: C.redDk },
  alertDetail: { fontSize: 13, color: C.text },
  followNote: { fontSize: 13, color: C.textSub, marginTop: 4 },
  sheetBody: { gap: 10, paddingBottom: 8 },
  choice: { justifyContent: 'center', minHeight: 48, borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingHorizontal: 14, backgroundColor: C.card },
  choiceOn: { backgroundColor: C.blueLt, borderColor: C.primary },
  choiceText: { fontSize: 13, fontWeight: '500', color: C.textSub },
  choiceTextOn: { color: C.primary },
  noteInput: { minHeight: 70, textAlignVertical: 'top' },
  rule: { borderTopWidth: 1, borderTopColor: C.gray100, paddingVertical: 10, gap: 6 },
  ruleHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  threshold: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  thresholdLabel: { fontSize: 13, color: C.textSub, minWidth: 140 },
  numberInput: { width: 72, textAlign: 'right' },
  unit: { fontSize: 12, color: C.textSub, minWidth: 48 },
  defaultText: { fontSize: 12, color: C.textHint },
})

