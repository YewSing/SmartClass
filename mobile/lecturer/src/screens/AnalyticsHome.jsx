import { useState, useEffect, useCallback, useRef } from 'react'
import {
  View, Text, TouchableOpacity, StyleSheet, Modal, FlatList, ScrollView, TextInput, ActivityIndicator,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLecturer } from '../context/LecturerContext'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import { Card, Heading, Muted, Btn, Toggle, Pills, IxSheet, Stat, ixStyles } from '../components/InteractionParts'
import * as api from '../services/api'
import {
  RANGES, dateParams, attendanceBars, participationBars, overviewStats, studentCells, sortStudents, ruleLabel,
  shortDate, pct, ratePct, num, FOLLOW_UPS, NOTE_MAX, followUpBadge, followUpBody, replaceAlert, THRESHOLDS,
  RULES, rulesForm, rulesBody, defaultText,
} from '../services/analytics'
import { C } from '../theme'

// Analytics tab (Module 7, plan-shino.md S66): one class's course at a time. Overview charts (FR-703), the
// students with a drill-down (FR-704), the at-risk list with follow-up (FR-712) and the at-risk thresholds
// (FR-709). The Export button keeps M3's attendance report (FR-310); "Analytics CSV" is FR-707.

const SECTIONS = [
  { key: 'overview', label: 'Overview' },
  { key: 'students', label: 'Students' },
  { key: 'risk', label: 'At risk' },
  { key: 'settings', label: 'Thresholds' },
]

function Dropdown({ value, items, onChange, testID }) {
  const [open, setOpen] = useState(false)
  const selected = items.find(i => i.value === value)
  return (
    <>
      <TouchableOpacity style={dd.box} onPress={() => setOpen(true)} activeOpacity={0.7} testID={testID}
        accessibilityRole="button">
        <Text style={dd.label} numberOfLines={1}>{selected?.label ?? '—'}</Text>
        <Ionicons name="chevron-down" size={14} color={C.text} />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={dd.overlay} onPress={() => setOpen(false)} activeOpacity={1}>
          <View style={dd.sheet}>
            <FlatList
              data={items}
              keyExtractor={i => String(i.value)}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={[dd.option, item.value === value && dd.optionActive]}
                  onPress={() => { onChange(item.value); setOpen(false) }}
                  testID={testID ? `${testID}-option` : undefined}
                >
                  <Text style={[dd.optionText, item.value === value && dd.optionTextActive]}>{item.label}</Text>
                </TouchableOpacity>
              )}
            />
          </View>
        </TouchableOpacity>
      </Modal>
    </>
  )
}

// A column chart: one bar per class session, the value above it and the date under it
function BarChart({ data, tone = C.primary, testID, empty }) {
  if (!data.length) return <Muted testID={`${testID}-empty`}>{empty}</Muted>
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chart}>
      {data.map(b => (
        <View key={b.key} style={s.col} testID={testID} accessibilityLabel={`${b.label}: ${b.text}`}>
          <Text style={s.colValue}>{b.text}</Text>
          <View style={s.colTrack}>
            <View style={[s.colFill, { height: `${Math.round(b.height * 100)}%`, backgroundColor: tone }]} />
          </View>
          <Text style={s.colLabel}>{b.label}</Text>
        </View>
      ))}
    </ScrollView>
  )
}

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

// ─── Overview ────────────────────────────────────────────────────────────────

function Overview({ d, report, onExport, exporting }) {
  const stats = overviewStats(d)
  return (
    <>
      <View style={s.stats}>
        {stats.map(st => <Stat key={st.key} label={st.label} value={st.value} testID={`analytics-stat-${st.key}`} />)}
      </View>

      <Card>
        <Heading>Attendance by class</Heading>
        <BarChart data={attendanceBars(d.attendance_trend)} testID="analytics-att-bar" tone={C.green}
          empty="No finished classes in this period." />
      </Card>

      <Card>
        <Heading>Participation per student</Heading>
        <BarChart data={participationBars(d.participation_trend)} testID="analytics-part-bar"
          empty="No finished classes in this period." />
        <Muted>Poll answers, questions and reactions per expected student in each class.</Muted>
      </Card>

      {d.lowest_engagement_sessions?.length ? (
        <Card>
          <Heading>Quietest classes</Heading>
          {d.lowest_engagement_sessions.map(x => (
            <Row key={x.session_id} testID="analytics-low-session" title={shortDate(x.date)}
              sub={`${x.participants} of ${x.expected} took part · ${x.questions} questions · ${x.confusion} "I don't understand"`}
              right={<Text style={s.figure}>{num(x.per_student, 2)}</Text>} />
          ))}
        </Card>
      ) : null}

      <Card>
        <Heading>Graded quizzes</Heading>
        {d.graded_quizzes?.length ? d.graded_quizzes.map(q => (
          <Row key={q.quiz_id} testID="analytics-quiz" title={q.title}
            sub={`${shortDate(q.date)} · ${q.takers} took it · lowest ${pct(q.lowest)}, highest ${pct(q.highest)}`}
            right={<Text style={s.figure} testID="analytics-quiz-average">{pct(q.average)}</Text>} />
        )) : <Muted testID="analytics-quiz-empty">No graded quizzes in this period.</Muted>}
      </Card>

      {d.games?.length ? (
        <Card>
          <Heading>Live games</Heading>
          {d.games.map(g => (
            <Row key={g.quiz_id} testID="analytics-game" title={g.title}
              sub={`${shortDate(g.date)} · ${g.players} played · ${g.questions_asked} questions`}
              right={<Text style={s.figure}>{ratePct(g.correct_rate)}</Text>} />
          ))}
        </Card>
      ) : null}

      <Card>
        <Heading>Topics</Heading>
        {d.most_missed_topics?.length ? (
          <View style={s.missed}>
            <Text style={s.missedLabel}>Most missed:</Text>
            {d.most_missed_topics.map(t => (
              <Badge key={`${t.quiz_type}-${t.topic}`} variant="orange">{`${t.topic ?? 'No topic'} ${ratePct(t.correct_rate)}`}</Badge>
            ))}
          </View>
        ) : null}
        {d.topics?.length ? d.topics.map(t => (
          <Row key={`${t.quiz_type}-${t.topic}`} testID="analytics-topic" title={t.topic ?? 'No topic'}
            sub={`${t.quiz_type === 'game' ? 'Live games' : 'Graded'} · ${t.answered_count} answers from ${t.students} students`}
            right={t.enough_data
              ? <Text style={s.figure} testID="analytics-topic-rate">{ratePct(t.correct_rate)}</Text>
              : <Badge variant="gray">Not enough data</Badge>} />
        )) : <Muted>No quiz questions with topics yet.</Muted>}
      </Card>

      <Card>
        <Heading>Attendance report</Heading>
        <Muted>
          {report ? `${report.sessions} sessions held · ${report.students} enrolled in this class. Use Export above for the attendance CSV.`
            : 'Loading…'}
        </Muted>
        <View style={s.actionsRow}>
          <Btn label="Analytics CSV" icon="download-outline" kind="soft" onPress={onExport} busy={exporting}
            testID="analytics-export" />
        </View>
      </Card>
    </>
  )
}

// ─── Students ────────────────────────────────────────────────────────────────

function Students({ d, onOpen }) {
  const rows = sortStudents(d.students)
  if (!rows.length) return <Card><Muted>No students enrolled.</Muted></Card>
  return (
    <Card>
      <Heading>{`${rows.length} students`}</Heading>
      {rows.map(st => {
        const cells = studentCells(st)
        return (
          <TouchableOpacity key={st.student_id} style={s.student} onPress={() => onOpen(st)} testID="analytics-student"
            accessibilityRole="button">
            <View style={s.studentHead}>
              <View style={s.flex1}>
                <Text style={s.rowTitle}>{st.name}</Text>
                <Text style={s.rowSub}>{st.matric_no}</Text>
              </View>
              {st.at_risk.map(r => <Badge key={r} variant="red" dot>{ruleLabel(r)}</Badge>)}
              <Ionicons name="chevron-forward" size={16} color={C.textHint} />
            </View>
            <View style={s.cells}>
              <Cell label="Attendance" value={cells.attendance} testID="analytics-student-attendance" />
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

function Cell({ label, value, testID }) {
  return (
    <View style={s.cell}>
      <Text style={s.cellLabel}>{label}</Text>
      <Text style={[s.cellValue, value === 'Not enough data' && s.cellNoData]} testID={testID}>{value}</Text>
    </View>
  )
}

// ─── At risk ─────────────────────────────────────────────────────────────────

function AtRisk({ list, history, onHistory, onFollowUp, onOpen }) {
  return (
    <>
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
            <TouchableOpacity style={s.studentHead} onPress={() => onOpen(st)} accessibilityRole="button">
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

function Thresholds({ occId, showToast, onSaved }) {
  const [settings, setSettings] = useState(null)
  const [form, setForm] = useState(null)
  const [error, setError] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const r = await api.getRiskRules(occId)
      setSettings(r)
      setForm(rulesForm(r))
    } catch (e) { setLoadError(e.message) }
  }, [occId])
  useEffect(() => { setSettings(null); load() }, [load])

  if (loadError) return <LoadFailed message={loadError} onRetry={load} testID="analytics-rules-error" />
  if (!settings || !form) return <Card><ActivityIndicator color={C.primary} /></Card>

  const setValue = (field, v) => { setForm(f => ({ ...f, values: { ...f.values, [field]: v } })); setError(null) }
  const setOn = (rule, v) => { setForm(f => ({ ...f, enabled: { ...f.enabled, [rule]: v } })); setError(null) }
  const save = async () => {
    const { body, error: e } = rulesBody(form, settings)
    if (e) { setError(e); return }
    if (!body) { showToast?.('Nothing changed.', 'info'); return }
    setBusy(true)
    try {
      const r = await api.saveRiskRules(occId, body)
      setSettings(r)
      setForm(rulesForm(r))
      onSaved?.()      // the class view applies the new thresholds at once; stored alerts follow the next evaluation
      showToast?.('Thresholds saved. The at-risk list follows within a minute; open it again to see the change.', 'success')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <Heading>At-risk rules for this course</Heading>
      <Muted>A student is flagged when a rule that is on holds. Rules skip students with too little data.</Muted>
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
  const { state, openModal, loadAllClasses, showToast } = useLecturer()
  const { allClasses } = state
  const [occId, setOccId] = useState(null)
  const [range, setRange] = useState('semester')
  const [section, setSection] = useState('overview')
  const [report, setReport] = useState(null)   // { sessions, students }: M3's attendance report, for Export
  const [dash, setDash] = useState(null)
  const [dashError, setDashError] = useState(null)
  const [alerts, setAlerts] = useState(null)
  const [history, setHistory] = useState(false)
  const [following, setFollowing] = useState(null)   // { student, alert }
  const [exporting, setExporting] = useState(false)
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

  const params = dateParams(range)
  const paramsKey = JSON.stringify(params)

  // Each load numbers its request; an answer to an older one (another class or range) is dropped
  const seq = useRef({ dash: 0, report: 0, alerts: 0 })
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

  const loadAlerts = useCallback(async () => {
    if (!occId) return
    const current = latest('alerts')
    setAlerts(null)
    try {
      const l = await api.getRiskAlerts(occId, history ? { state: 'all', includeDismissed: true } : {})
      if (current()) setAlerts(l)
    } catch (e) { if (current()) showToast?.(e.message, 'error') }
  }, [occId, history, showToast])
  useEffect(() => { loadAlerts() }, [loadAlerts])
  // Opening the at-risk list reads it again: the background evaluation may have changed it
  useEffect(() => { if (section === 'risk') loadAlerts() }, [section])
  const onRulesSaved = useCallback(() => { loadDash(); loadAlerts() }, [loadDash, loadAlerts])

  const cls = allClasses.find(c => c.id === occId)
  const onExport = () => {
    if (!occId || !report) return
    openModal('export', {
      scope: 'occurrence',
      id: occId,
      filename: `attendance_report_${cls?.code ?? 'report'}_${new Date().getFullYear()}.csv`,
      dateParams: params,
      subtitle: `${cls?.code ?? ''} · ${RANGES.find(r => r.value === range).label}`,
      sessionCount: report.sessions,
      studentCount: report.students,
    })
  }
  const onAnalyticsCsv = async () => {
    if (!occId || exporting) return
    setExporting(true)
    // the server's name: analytics_<course>[_<from>_<to>] with YYYYMMDD dates
    const suffix = params.from ? `_${params.from.replaceAll('-', '')}_${params.to.replaceAll('-', '')}` : ''
    try {
      showToast?.(await api.exportAnalyticsCsv(occId, `analytics_${cls?.code ?? 'course'}${suffix}.csv`, params), 'success')
    } catch (e) {
      showToast?.(e.message, 'error')
    } finally {
      setExporting(false)
    }
  }
  const openStudent = (st) => navigation.navigate('AnalyticsStudent', {
    occId, studentId: st.student_id, name: st.name, code: cls?.code, range,
  })
  const saveFollowUp = async (body) => {
    const updated = await api.followUpAlert(occId, following.alert.id, body)
    setFollowing(null)
    if (!history && updated.follow_up === 'dismissed') loadAlerts()   // leaves the working list
    else setAlerts(l => replaceAlert(l, updated))
    showToast?.('Follow-up saved.', 'success')
  }

  const riskCount = alerts && !history ? alerts.student_count : dash?.at_risk_count
  const pills = SECTIONS.map(x => ({ ...x, count: x.key === 'risk' ? riskCount ?? 0 : x.key === 'students' ? dash?.student_count ?? 0 : undefined }))

  return (
    <View style={s.screen}>
      <Topbar
        title="Analytics"
        right={
          <TouchableOpacity style={[s.exportBtn, !report && s.disabled]} onPress={onExport} testID="analytics-attendance-export">
            <Ionicons name="download-outline" size={14} color="#fff" />
            <Text style={s.exportBtnText}>Export</Text>
          </TouchableOpacity>
        }
      />
      <ScrollView style={s.flex1} contentContainerStyle={s.content}>
        <View style={s.pickerRow}>
          <Dropdown value={occId} testID="analytics-class"
            items={allClasses.map(c => ({ label: `${c.code} — ${c.name}${c.label ? ` (${c.label})` : ''}`, value: c.id }))}
            onChange={setOccId} />
          <Dropdown value={range} items={RANGES} onChange={setRange} testID="analytics-range" />
        </View>
        {dash ? <Muted testID="analytics-course">{`${dash.course_code} · whole course, all its classes`}</Muted> : null}
        <Pills items={pills.map(p => (p.count === undefined ? { ...p, count: '' } : p))} value={section}
          onChange={setSection} testIDPrefix="analytics-tab" />

        {!allClasses.length ? <Card><Muted>No classes yet.</Muted></Card>
          : section === 'settings' ? (occId ? <Thresholds occId={occId} showToast={showToast} onSaved={onRulesSaved} /> : null)
            : section === 'risk' ? (
              <AtRisk list={alerts} history={history} onHistory={setHistory} onOpen={openStudent}
                onFollowUp={(student, alert) => setFollowing({ student, alert })} />
            ) : dashError ? <LoadFailed message={dashError} onRetry={loadDash} testID="analytics-error" />
              : !dash ? <Card testID="analytics-loading"><ActivityIndicator color={C.primary} /></Card>
                : section === 'students' ? <Students d={dash} onOpen={openStudent} />
                  : <Overview d={dash} report={report} onExport={onAnalyticsCsv} exporting={exporting} />}
      </ScrollView>
      <FollowUpSheet target={following} onClose={() => setFollowing(null)} onSave={saveFollowUp} />
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  flex1: { flex: 1 },
  content: { padding: 16, gap: 4, paddingBottom: 32 },
  exportBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: C.primary, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6,
  },
  disabled: { opacity: 0.5 },
  exportBtnText: { fontSize: 13, fontWeight: '600', color: '#fff' },
  pickerRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingTop: 4 },
  col: { width: 44, alignItems: 'center', gap: 4 },
  colValue: { fontSize: 11, fontWeight: '600', color: C.text },
  colTrack: { width: 20, height: 110, borderRadius: 5, backgroundColor: C.gray100, justifyContent: 'flex-end', overflow: 'hidden' },
  colFill: { width: '100%', borderRadius: 5 },
  colLabel: { fontSize: 10, color: C.textSub },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9,
    borderTopWidth: 1, borderTopColor: C.gray100,
  },
  rowTitle: { fontSize: 14, fontWeight: '500', color: C.text },
  rowSub: { fontSize: 12, color: C.textSub, marginTop: 2 },
  figure: { fontSize: 15, fontWeight: '600', color: C.text },
  missed: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 8 },
  missedLabel: { fontSize: 12, color: C.textSub },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8, marginBottom: 4 },
  errorCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.redLt, borderColor: C.redLt },
  errorText: { fontSize: 13, color: C.redDk },
  student: { paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.gray100, gap: 8 },
  studentHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  cells: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { flexGrow: 1, flexBasis: '22%', minWidth: 120 },
  cellLabel: { fontSize: 11, color: C.textHint },
  cellValue: { fontSize: 13, fontWeight: '600', color: C.text },
  cellNoData: { fontWeight: '400', color: C.textHint },
  alert: { borderTopWidth: 1, borderTopColor: C.gray100, paddingTop: 10, marginTop: 10, gap: 3 },
  alertHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  alertRule: { fontSize: 14, fontWeight: '600', color: C.redDk },
  alertDetail: { fontSize: 13, color: C.text },
  followNote: { fontSize: 12, color: C.gray600, backgroundColor: C.gray50, borderRadius: 8, padding: 8, marginTop: 4 },
  sheetBody: { gap: 10, paddingBottom: 8 },
  choice: { borderWidth: 1, borderColor: C.border, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 7, backgroundColor: C.card },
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
  defaultText: { fontSize: 11, color: C.textHint },
})

const dd = StyleSheet.create({
  box: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6,
    borderWidth: 1, borderColor: C.border, borderRadius: 8, backgroundColor: C.card,
    paddingHorizontal: 10, paddingVertical: 8,
  },
  label: { flex: 1, fontSize: 13, fontWeight: '500', color: C.text },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: C.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: 320, paddingVertical: 8,
  },
  option: { paddingHorizontal: 20, paddingVertical: 14 },
  optionActive: { backgroundColor: C.blueLt },
  optionText: { fontSize: 14, color: C.text },
  optionTextActive: { color: C.primary, fontWeight: '600' },
})
