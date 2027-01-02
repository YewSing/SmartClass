// Interaction summary of one class session (Module 5; FR-518, FR-519):
// one category at a time — Questions, Polls, Quick questions, Reactions, Confusion — chosen with pill
// buttons instead of one long page, plus the Excel report. Opened from Home (latest-class card), the
// live screen and the Interaction tab. Names show on quick answers and on questions
// that weren't asked anonymously.
import { useCallback, useEffect, useState } from 'react'
import { View, Text, ScrollView, StyleSheet, RefreshControl } from 'react-native'
import Topbar from '../components/Topbar'
import Badge from '../components/Badge'
import {
  Card, Heading, Muted, Loading, LoadError, Btn, QuestionRow, PollResults, ReactionGrid,
  ConfusionTimeline, TopicList, Stat, Pills, AnswerBy, ixStyles,
} from '../components/InteractionParts'
import { useLecturer } from '../context/LecturerContext'
import * as api from '../services/api'
import { interactionState, reactionTimelineRows, summaryCsvName, summaryPills } from '../services/interaction'
import { C } from '../theme'

function QuestionsPart({ summary }) {
  const qc = summary.question_counts
  return (
    <View testID="ix-summary-part-questions">
      <View style={[ixStyles.wrap, styles.gapBelow]}>
        <Stat label="Questions" value={qc.asked} testID="ix-summary-asked" />
        <Stat label="Answered" value={qc.answered} testID="ix-summary-answered" />
        <Stat label="Anonymous" value={qc.anonymous} testID="ix-summary-anonymous" />
        <Stat label="Upvotes" value={qc.upvotes} testID="ix-summary-upvotes" />
      </View>
      {summary.questions.map(q => <QuestionRow key={q.id} q={q} testID="ix-summary-question" />)}
    </View>
  )
}

function PollsPart({ summary }) {
  return (
    <View testID="ix-summary-part-polls">
      {!summary.polls.length ? <Card><Muted>No polls this class.</Muted></Card> : null}
      {summary.polls.map(p => (
        <Card key={p.id} testID="ix-summary-poll">
          <Text style={ixStyles.title}>{p.question}</Text>
          <Text style={styles.meta}>{p.total_voters ?? 0} voted · {p.multiple ? 'multiple choice' : 'single choice'}</Text>
          <PollResults poll={p} testID="ix-summary-poll-option" />
        </Card>
      ))}
    </View>
  )
}

function QuickPart({ summary }) {
  return (
    <View testID="ix-summary-part-quick">
      {!summary.quick_questions.length ? <Card><Muted>No quick questions this class.</Muted></Card> : null}
      {summary.quick_questions.map(qq => (
        <Card key={qq.id} testID="ix-summary-quick">
          <Text style={ixStyles.title}>{qq.prompt}</Text>
          <Text style={styles.meta}>{qq.answer_count} {qq.answer_count === 1 ? 'answer' : 'answers'}</Text>
          {qq.answers.map(a => (
            <View key={a.id} style={styles.answer} testID="ix-summary-quick-answer">
              <AnswerBy answer={a} />
              <Text style={styles.answerText}>{a.text}</Text>
            </View>
          ))}
        </Card>
      ))}
    </View>
  )
}

const students = (n) => `${n} ${n === 1 ? 'student' : 'students'}`

function ReactionsPart({ summary }) {
  const rows = reactionTimelineRows(summary.reaction_timeline)
  return (
    <View testID="ix-summary-part-reactions">
      {/* Students, not taps: a reaction is on until it is taken back */}
      <Card>
        <Text style={[ixStyles.title, styles.gapBelow]} testID="ix-summary-reactions-total">{students(summary.reactors)} reacted</Text>
        <ReactionGrid counts={summary.reaction_people} testIDPrefix="ix-summary-reaction" />
      </Card>
      {rows.length ? <Heading>During the class</Heading> : null}
      {rows.length ? <Card testID="ix-summary-reaction-timeline">
        {rows.map((r, i) => (
          <View key={r.start} style={[ixStyles.row, styles.timeRow, i > 0 && styles.timeBorder]}>
            <Text style={styles.time}>{r.label}</Text>
            <View style={[ixStyles.wrap, styles.flex1]}>
              {r.items.map(it => (
                <Text key={it.kind} style={styles.timeItem}>{it.emoji} {it.label} {it.count}</Text>
              ))}
            </View>
          </View>
        ))}
      </Card> : null}
    </View>
  )
}

function ConfusionPart({ summary }) {
  const c = summary.confusion
  return (
    <View testID="ix-summary-part-confusion">
      <Card testID="ix-summary-confusion">
        <Text style={ixStyles.title}>
          <Text testID="ix-summary-confusion-total">{c.people}</Text> {c.people === 1 ? 'student' : 'students'} ·{' '}
          <Text testID="ix-summary-spikes">{c.spikes}</Text>{' '}
          {c.spikes === 1 ? 'spike' : 'spikes'}
        </Text>
        <ConfusionTimeline timeline={c.timeline} testID="ix-summary-confusion-bar" />
        <TopicList topics={c.topics} testID="ix-summary-topic" />
      </Card>
    </View>
  )
}

const PARTICIPATION = [
  ['questions', 'question', 'questions'], ['polls_answered', 'poll', 'polls'],
  ['quick_answers', 'quick answer', 'quick answers'], ['reactions', 'reaction', 'reactions'],
]

function ParticipationOverview({ summary }) {
  return (
    <Card testID="ix-summary-participants">
      <Text style={ixStyles.title} testID="ix-summary-participant-total">
        {summary.participants} of {summary.enrolled_students} students took part
      </Text>
      <Text style={styles.meta}>Anonymous questions and confusion are not listed by name.</Text>
      {summary.identified_participants.length ? summary.identified_participants.map((p) => (
        <View key={p.matric_no} style={styles.participantRow} testID="ix-summary-participant">
          <Text style={ixStyles.title}>{p.name}<Text style={styles.matric}>{`  ${p.matric_no}`}</Text></Text>
          <Text style={styles.meta}>
            {PARTICIPATION.filter(([k]) => p[k] > 0).map(([k, one, many]) => `${p[k]} ${p[k] === 1 ? one : many}`).join(' · ')}
          </Text>
        </View>
      )) : null}
    </Card>
  )
}

const PARTS = {
  participants: ParticipationOverview, questions: QuestionsPart, polls: PollsPart,
  quick: QuickPart, reactions: ReactionsPart, confusion: ConfusionPart,
}

export default function InteractionSummary({ route, navigation }) {
  const sessionId = route.params?.sessionId
  const { showToast } = useLecturer()
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [exportingWorkbook, setExportingWorkbook] = useState(false)
  const [part, setPart] = useState('questions')

  const load = useCallback(async () => {
    try {
      setSummary(await api.getInteractionSummary(sessionId))
      setError(null)
    } catch (e) { setError(e.message) }
  }, [sessionId])

  useEffect(() => { setSummary(null); setPart('questions'); load() }, [load])

  const exportWorkbook = async () => {
    setExportingWorkbook(true)
    try {
      const name = summaryCsvName(summary).replace(/\.csv$/i, '.xlsx')
      const msg = await api.exportInteractionXlsx(sessionId, name)
      if (msg) showToast(msg, 'success')
    } catch (e) { showToast(e.message ?? 'Export failed', 'error') } finally { setExportingWorkbook(false) }
  }

  const st = interactionState(summary)
  const header = (
    <Topbar
      title="Interaction summary"
      sub={summary ? `${summary.course_code} · ${summary.class_date ?? ''}` : ''}
      onBack={() => navigation.goBack()}
      right={summary ? <Badge variant={st.ended ? 'gray' : st.variant} dot={st.open}>{st.ended ? 'Ended' : st.label}</Badge> : null}
    />
  )

  if (!summary) {
    return (
      <View style={styles.screen}>
        {header}
        <View style={styles.content}>
          {error ? <LoadError message={error} onRetry={load} testID="ix-summary-error" /> : <Loading text="Loading the summary…" />}
        </View>
      </View>
    )
  }

  const Part = PARTS[part] ?? QuestionsPart
  return (
    <View style={styles.screen}>
      {header}
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={C.primary} colors={[C.primary]}
          onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false) }} />}
      >
        {error ? <LoadError message={error} onRetry={load} testID="ix-summary-error" /> : null}
        <View style={styles.toolbar}>
          <Text style={[styles.meta, styles.flex1]}>{summary.course_name}</Text>
          <Btn kind="primary" icon="download-outline" label="Export report" busy={exportingWorkbook}
            onPress={exportWorkbook} testID="ix-summary-export" />
        </View>
        <Pills items={summaryPills(summary)} value={part} onChange={setPart} />
        <View style={styles.part}><Part summary={summary} /></View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  flex1: { flex: 1 },
  content: { padding: 16, paddingBottom: 32, width: '100%' },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  part: { marginTop: 4 },
  participantRow: { borderTopWidth: 1, borderTopColor: C.border, paddingVertical: 12, marginTop: 12, marginBottom: -12 },
  matric: { fontSize: 12, fontWeight: '400', color: C.textHint },
  gapBelow: { marginBottom: 8 },
  meta: { fontSize: 12, color: C.textSub, marginTop: 4 },
  timeRow: { alignItems: 'flex-start', paddingVertical: 8 },
  timeBorder: { borderTopWidth: 1, borderTopColor: C.border },
  time: { width: 48, fontSize: 13, fontWeight: '600', color: C.textSub },
  timeItem: { fontSize: 13, color: C.text },
  answer: { borderTopWidth: 1, borderTopColor: C.border, paddingVertical: 8, marginTop: 4 },
  answerText: { fontSize: 13, color: C.text },
})
