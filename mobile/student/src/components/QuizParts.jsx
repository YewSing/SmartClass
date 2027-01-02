// Pieces of the student's graded quiz screens (FR-607, FR-608, FR-616).
import { useCallback, useRef, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import Badge from './Badge'
import { SectionTitle, TitleLink, EmptyRow, dashStyles } from './DashboardParts'
import * as api from '../services/api'
import { cardBadge, cardAction, quizScreen, cardWhen, cardMeta, activeCards, clockLabel, isLowTime } from '../services/quiz'
import { C } from '../theme'

// Opens a card in the Quiz tab: the attempt (start/resume) or the result; nothing when there is none yet.
// From another tab, Back returns to the quiz list.
export function openQuizCard(navigation, card) {
  const target = quizScreen(card)
  if (target) navigation.navigate('Quiz', { screen: target.screen, params: target.params, initial: false })
}

const WHEN = { green: C.greenDk, orange: C.orangeDk, blue: C.blueDk, gray: C.textSub }

// A quiz, always laid out the same: title and state, then its one date, then its size. `boxed`: a card of
// its own, else a row of the card it is in. `hideCourse`: on a course's own page the code says nothing new.
export function QuizCard({ card, onPress, first, boxed, hideCourse }) {
  const b = cardBadge(card)
  const action = cardAction(card)
  const when = cardWhen(card)
  return (
    <TouchableOpacity
      style={boxed ? styles.boxed : [styles.row, !first && dashStyles.rowBorder]}
      onPress={onPress}
      disabled={!action}
      testID="quiz-card"
      accessibilityRole="button"
      accessibilityLabel={`${card.title}, ${b.label}`}
    >
      <View style={styles.titleRow}>
        <Text style={styles.title} numberOfLines={2}>{card.title}</Text>
        <Badge variant={b.variant} dot>{b.label}</Badge>
      </View>
      <View style={styles.when} testID="quiz-card-when">
        <Ionicons name="time-outline" size={15} color={WHEN[when.tone]} />
        <Text style={[styles.whenText, { color: WHEN[when.tone] }]}>{when.text}</Text>
      </View>
      <Text style={styles.meta}>{hideCourse ? cardMeta(card).replace(`${card.course_code} · `, '') : cardMeta(card)}</Text>
    </TouchableOpacity>
  )
}

// Reads the student's quiz cards on every visit of the screen that uses it
export function useQuizCards() {
  const [cards, setCards] = useState(null)
  const [error, setError] = useState(null)
  const busy = useRef(false)
  const load = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      const r = await api.getMyQuizzes()
      setCards(r.quizzes)
      setError(null)
    } catch (e) {
      setError(e.message || "Couldn't load your quizzes.")
    } finally {
      busy.current = false
    }
  }, [])
  useFocusEffect(useCallback(() => { load() }, [load]))
  return { cards, error, load }
}

// Home: the quizzes still to do (open, in progress, upcoming), with a link to all of them
export function QuizHomeSection({ navigation }) {
  const { cards, error, load } = useQuizCards()
  const active = activeCards(cards)
  return (
    <>
      <SectionTitle right={(
        <TitleLink label="All quizzes" onPress={() => navigation.navigate('Quiz', { screen: 'QuizzesScreen' })} testID="dash-quizzes-all" />
      )}>Quizzes</SectionTitle>
      <View style={dashStyles.card} testID="dash-quizzes">
        {cards == null && !error ? <EmptyRow text="Loading quizzes…" /> : null}
        {error && cards == null ? (
          <TouchableOpacity onPress={load} testID="dash-quizzes-error" accessibilityRole="button">
            <EmptyRow text={`${error} Tap to retry.`} />
          </TouchableOpacity>
        ) : null}
        {cards != null && active.length === 0 ? <EmptyRow text="No quizzes to do." testID="dash-quizzes-empty" /> : null}
        {active.map((c, i) => (
          <QuizCard key={c.id} card={c} first={i === 0} onPress={() => openQuizCard(navigation, c)} />
        ))}
      </View>
    </>
  )
}

// The countdown: red in the last minute
export function ClockPill({ seconds, label = 'Time left', testID = 'quiz-clock' }) {
  const low = isLowTime(seconds)
  return (
    <View style={[styles.clock, low && styles.clockLow]} testID={testID}
      accessibilityLabel={`${label} ${clockLabel(seconds)}`}>
      <Ionicons name="time-outline" size={15} color={low ? C.redDk : C.primary} />
      <Text style={[styles.clockText, low && styles.clockTextLow]}>{clockLabel(seconds)}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  boxed: {
    gap: 6, backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.border, padding: 14, marginBottom: 8,
  },
  row: { gap: 6, paddingVertical: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  title: { flexShrink: 1, fontSize: 15, fontWeight: '700', color: C.text },
  when: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  whenText: { flexShrink: 1, fontSize: 13, fontWeight: '700' },
  meta: { fontSize: 12, color: C.textSub },
  clock: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 16, backgroundColor: C.blueLt,
  },
  clockLow: { backgroundColor: C.redLt },
  clockText: { fontSize: 14, fontWeight: '600', color: C.primary, fontVariant: ['tabular-nums'] },
  clockTextLow: { color: C.redDk },
})
