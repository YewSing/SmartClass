// Pieces of the home dashboard (plan-shino.md S20; FR-201, FR-202, FR-208). The same file is in the
// lecturer app.
import { useCallback, useEffect, useReducer, useRef } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import Badge from './Badge'
import { attentionPreview, dashboardReducer, initialDashboard } from '../services/dashboard'
import { priorityBadge, timeLabel } from '../services/notifications'
import { C } from '../theme'

// Loads the dashboard on every visit and whenever the unread count changes (a notification arrived
// live or was read elsewhere), so the priority list stays right without polling. Overlapping
// requests are folded into one more load after the current one.
export function useDashboard(load, unread) {
  const [state, dispatch] = useReducer(dashboardReducer, initialDashboard)
  const busy = useRef(false)
  const again = useRef(false)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  const refresh = useCallback(async () => {
    if (busy.current) { again.current = true; return }
    busy.current = true
    dispatch({ type: 'loading' })
    try {
      const data = await load()
      if (alive.current) dispatch({ type: 'loaded', data })
    } catch (e) {
      if (alive.current) dispatch({ type: 'failed', error: e?.message || "Couldn't load the dashboard." })
    } finally {
      busy.current = false
      if (again.current && alive.current) { again.current = false; refresh() }
    }
  }, [load])

  useFocusEffect(useCallback(() => { refresh() }, [refresh]))
  const seen = useRef(unread)
  useEffect(() => {
    if (seen.current === unread) return
    seen.current = unread
    refresh()
  }, [unread, refresh])

  return { dash: state, dispatch, refresh }
}

export function SectionTitle({ children, right }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{children}</Text>
      {right ?? null}
    </View>
  )
}

// A text link on the right of a section title
export function TitleLink({ label, onPress, testID }) {
  return (
    <TouchableOpacity onPress={onPress} style={styles.titleLink} testID={testID} accessibilityRole="button">
      <Text style={styles.titleLinkText}>{label}</Text>
    </TouchableOpacity>
  )
}

export function LoadingCard() {
  return (
    <View style={[styles.card, styles.center]} testID="dash-loading">
      <ActivityIndicator color={C.primary} />
      <Text style={styles.muted}>Loading your dashboard…</Text>
    </View>
  )
}

// First load failed (nothing to show), or a re-load failed (`inline`: the old data stays below)
export function ErrorCard({ message, onRetry, inline = false }) {
  return (
    <View style={[styles.card, styles.errorCard, inline && styles.errorInline]} testID="dash-error">
      <Ionicons name="cloud-offline-outline" size={18} color={C.redDk} />
      <View style={styles.flex1}>
        <Text style={styles.errorTitle}>
          {inline ? "Couldn't refresh the dashboard" : "Couldn't load the dashboard"}
        </Text>
        {message ? <Text style={styles.errorText}>{message}</Text> : null}
      </View>
      <TouchableOpacity onPress={onRetry} style={styles.retry} testID="dash-retry" accessibilityRole="button">
        <Text style={styles.retryText}>Retry</Text>
      </TouchableOpacity>
    </View>
  )
}

export function EmptyRow({ text, testID }) {
  return <Text style={styles.empty} testID={testID}>{text}</Text>
}

// Recent unread urgent and important notifications, newest first (FR-208), as one card: the newest few,
// then "See all" for the rest in the notification centre. Opening one marks it read and follows its
// link; it leaves this card once the server has it as read.
export function PriorityNotifications({ items, onOpen, onSeeAll }) {
  const { shown, more, total } = attentionPreview(items)
  if (!total) return null
  return (
    <View testID="dash-priority-list">
      <SectionTitle right={<Text style={styles.count} testID="dash-priority-count">{total} important</Text>}>
        Needs your attention
      </SectionTitle>
      <View style={[styles.card, styles.attention]}>
        {shown.map((n, i) => {
          const b = priorityBadge(n.priority)
          return (
            <TouchableOpacity
              key={n.id}
              style={[styles.priority, i > 0 && styles.rowBorder]}
              onPress={() => onOpen(n)}
              testID="dash-priority"
              accessibilityRole="button"
            >
              <View style={[styles.bar, n.priority === 'urgent' ? styles.urgent : styles.important]} />
              <View style={styles.flex1}>
                <View style={styles.priorityTop}>
                  <Badge variant={b.variant}>{b.label}</Badge>
                  <Text style={styles.time}>{timeLabel(n.created_at)}</Text>
                </View>
                <Text style={styles.priorityTitle} numberOfLines={1}>{n.title}</Text>
                {n.message ? <Text style={styles.priorityMsg} numberOfLines={1}>{n.message}</Text> : null}
              </View>
            </TouchableOpacity>
          )
        })}
        <TouchableOpacity style={styles.seeAll} onPress={onSeeAll} testID="dash-priority-all" accessibilityRole="button">
          <Text style={styles.seeAllText}>{more ? `See all (${more} more)` : 'Open notifications'}</Text>
          <Ionicons name="chevron-forward" size={16} color={C.primary} />
        </TouchableOpacity>
      </View>
    </View>
  )
}

export const dashStyles = StyleSheet.create({
  card: {
    backgroundColor: C.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    marginBottom: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingVertical: 10,
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: C.border },
  rowMain: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 14, fontWeight: '600', color: C.text },
  rowSub: { fontSize: 12, color: C.textSub },
  code: { fontSize: 12, fontWeight: '700', color: C.primary },
  note: { fontSize: 11, color: C.textHint, marginTop: 4 },
})

const styles = StyleSheet.create({
  ...dashStyles,
  flex1: { flex: 1 },
  center: { alignItems: 'center', gap: 8, paddingVertical: 22 },
  muted: { fontSize: 13, color: C.textSub },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 34,
  },
  titleLink: { minHeight: 48, justifyContent: 'center', paddingLeft: 16 },
  titleLinkText: { fontSize: 13, fontWeight: '600', color: C.primary },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '600',
    color: C.textHint,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  errorCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.redLt, borderColor: '#FECACA' },
  errorInline: { marginTop: 10 },
  errorTitle: { fontSize: 14, fontWeight: '600', color: C.redDk },
  errorText: { fontSize: 12, color: C.redDk, marginTop: 2 },
  retry: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, backgroundColor: C.card, borderWidth: 1, borderColor: '#FECACA' },
  retryText: { fontSize: 13, fontWeight: '600', color: C.redDk },
  empty: { fontSize: 13, color: C.textSub, paddingVertical: 6 },
  attention: { paddingVertical: 4 },
  count: { fontSize: 12, fontWeight: '500', color: C.textSub },
  priority: { flexDirection: 'row', gap: 10, paddingVertical: 10 },
  bar: { width: 3, borderRadius: 2 },
  urgent: { backgroundColor: C.red },
  important: { backgroundColor: C.orange },
  priorityTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  priorityTitle: { fontSize: 14, fontWeight: '600', color: C.text, marginTop: 4 },
  priorityMsg: { fontSize: 13, color: C.textSub, lineHeight: 18 },
  seeAll: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
    borderTopWidth: 1, borderTopColor: C.border, minHeight: 48,
  },
  seeAllText: { fontSize: 13, fontWeight: '600', color: C.primary },
  time: { fontSize: 11, color: C.textHint },
})
