// Pieces of the student's graded quiz screens (plan-shino.md S51; FR-607, FR-608, FR-618).
import { useCallback, useRef, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import Badge from './Badge'
import { SectionTitle, EmptyRow, dashStyles } from './DashboardParts'
import * as api from '../services/api'
import { cardBadge, cardAction, cardWhen, cardMeta, activeCards, clockLabel, isLowTime } from '../services/quiz'
import { C } from '../theme'

// Where a card goes: the attempt (start/resume) or the result; null = nothing to open yet
export function openQuizCard(navigation, card) {
  const action = cardAction(card)
  if (action === 'start' || action === 'resume') navigation.navigate('QuizAttempt', { quizId: card.id, card })
  else if (action === 'result') navigation.navigate('QuizResult', { quizId: card.id })
  else if (action === 'game') navigation.navigate('QuizGame', { quizId: card.id, card })
}

export function QuizCard({ card, onPress, first }) {
  const b = cardBadge(card)
  const action = cardAction(card)
  return (
    <TouchableOpacity
      style={[dashStyles.row, !first && dashStyles.rowBorder]}
      onPress={onPress}
      disabled={!action}
      testID="quiz-card"
      accessibilityRole="button"
      accessibilityLabel={`${card.title}, ${b.label}`}
    >
      <View style={dashStyles.rowMain}>
        <Text style={dashStyles.rowTitle} numberOfLines={2}>{card.title}</Text>
        <Text style={dashStyles.rowSub}>{cardMeta(card)}</Text>
        <Text style={dashStyles.rowSub}>{cardWhen(card)}</Text>
      </View>
      <Badge variant={b.variant}>{b.label}</Badge>
      {action ? <Ionicons name="chevron-forward" size={16} color={C.gray400} /> : null}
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
        <TouchableOpacity onPress={() => navigation.navigate('Quizzes')} testID="dash-quizzes-all"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole="button">
          <Text style={styles.link}>All quizzes</Text>
        </TouchableOpacity>
      )}>Quizzes</SectionTitle>
      <View style={dashStyles.card} testID="dash-quizzes">
        {cards == null && !error ? <EmptyRow text="Loading quizzes…" /> : null}
        {error && cards == null ? (
          <TouchableOpacity onPress={load} testID="dash-quizzes-error" accessibilityRole="button">
            <EmptyRow text={`${error} Tap to retry.`} />
          </TouchableOpacity>
        ) : null}
        {cards != null && active.length === 0 ? <EmptyRow text="No quizzes to do right now." testID="dash-quizzes-empty" /> : null}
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
  link: { fontSize: 13, fontWeight: '500', color: C.primary },
  clock: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 16, backgroundColor: C.blueLt,
  },
  clockLow: { backgroundColor: C.redLt },
  clockText: { fontSize: 14, fontWeight: '600', color: C.primary, fontVariant: ['tabular-nums'] },
  clockTextLow: { color: C.redDk },
})
