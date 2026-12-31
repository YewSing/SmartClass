import { useEffect, useState, useCallback } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, RefreshControl, ActivityIndicator,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLecturer } from '../context/LecturerContext'
import Topbar from '../components/Topbar'
import * as api from '../services/api'
import { materialsSummary } from '../services/assistantHelpers'
import { C } from '../theme'

// Material status → label + colour (FR-804)
const STATUS_META = {
  indexed: { label: 'Indexed', color: C.greenDk, bg: C.greenLt },
  no_text: { label: 'No text', color: C.orangeDk, bg: C.orangeLt },
  unsupported: { label: 'Unsupported', color: C.gray600, bg: C.gray100 },
  error: { label: 'Error', color: C.redDk, bg: C.redLt },
  pending: { label: 'Pending', color: C.gray600, bg: C.gray100 },
}

function statusMeta(status) {
  return STATUS_META[status] ?? { label: status, color: C.gray600, bg: C.gray100 }
}

function TrendList({ title, icon, empty, rows }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Ionicons name={icon} size={16} color={C.primary} />
        <Text style={styles.cardTitle}>{title}</Text>
      </View>
      {rows.length === 0 ? (
        <Text style={styles.hintText}>{empty}</Text>
      ) : (
        <View style={styles.trendList}>
          {rows.map((r, i) => (
            <View key={i} style={styles.trendRow}>
              <Text style={styles.trendText} numberOfLines={2}>{r.label}</Text>
              <Text style={styles.trendCount}>{r.students}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  )
}

// What students ask, the way into "Before next class", and the course's materials (opened from the chat)
export default function AssistantInsights({ route, navigation }) {
  const { courseId, courseCode } = route.params
  const { showToast } = useLecturer()
  const [materials, setMaterials] = useState(null)
  const [trends, setTrends] = useState(null)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [materialsOpen, setMaterialsOpen] = useState(false)   // collapsed: the trends matter more day to day

  const loadData = useCallback(async (id) => {
    setLoading(true)
    try {
      const [mats, tr] = await Promise.all([api.getMaterials(id), api.getQuestionTrends(id)])
      setMaterials(mats)
      setTrends(tr)
    } catch (e) { showToast(e.message, 'error') } finally { setLoading(false) }
  }, [showToast])

  useEffect(() => { loadData(courseId) }, [courseId, loadData])

  const onSync = useCallback(async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const report = await api.syncMaterials(courseId)
      showToast(`Materials synced (${report.added ?? 0} new, ${report.updated ?? 0} updated)`, 'success')
      await loadData(courseId)
    } catch (e) {
      showToast(e.message, 'error')
    } finally { setSyncing(false) }
  }, [courseId, syncing, loadData, showToast])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await loadData(courseId)
    setRefreshing(false)
  }, [loadData, courseId])

  return (
    <View style={styles.flex}>
      <Topbar
        title="Insights"
        sub={courseCode}
        onBack={() => navigation.goBack()}
        right={
          <TouchableOpacity
            style={[styles.syncBtn, syncing && styles.btnDisabled]}
            testID="assistant-sync"
            onPress={onSync}
            disabled={syncing}
          >
            <Ionicons name="sync" size={14} color="#fff" />
            <Text style={styles.syncBtnText}>{syncing ? 'Syncing…' : 'Sync materials'}</Text>
          </TouchableOpacity>
        }
      />

      <ScrollView
        style={styles.flex}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        {/* "Before next class" note (FR-816) */}
        <TouchableOpacity
          style={[styles.card, styles.beforeCard]}
          onPress={() => navigation.navigate('BeforeClass', { courseId, courseCode })}
          accessibilityRole="button"
          testID="insights-before-class"
        >
          <Ionicons name="bulb-outline" size={20} color={C.primary} />
          <View style={styles.beforeText}>
            <Text style={styles.beforeTitle}>Before next class</Text>
            <Text style={styles.beforeSub}>What to revisit, and what the class missed most in quizzes</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={C.textSub} />
        </TouchableOpacity>

        {/* Question trends (FR-813) */}
        <Text style={styles.sectionLabel}>What students ask</Text>
        {!trends ? (
          <Text style={styles.hintText}>Loading…</Text>
        ) : (
          <>
            <TrendList
              title="Most asked topics" icon="chatbubbles-outline"
              empty="No topics have enough student questions yet."
              rows={(trends.mostAsked ?? []).map(t => ({ label: t.topic, students: t.students }))}
            />
            <TrendList
              title="Most cited materials" icon="document-text-outline"
              empty="No materials have been cited enough yet."
              rows={(trends.mostCited ?? []).map(t => ({ label: t.title, students: t.students }))}
            />
            <TrendList
              title="Topics the materials don't cover" icon="help-circle-outline"
              empty="Nothing asked is outside the materials yet."
              rows={(trends.uncovered ?? []).map(t => ({ label: t.topic, students: t.students }))}
            />
          </>
        )}

        {/* Materials status (FR-804) */}
        <TouchableOpacity
          style={styles.collapseHeader}
          onPress={() => setMaterialsOpen(o => !o)}
          testID="assistant-materials-toggle"
          accessibilityRole="button"
          accessibilityState={{ expanded: materialsOpen }}
        >
          <Text style={[styles.sectionLabel, styles.collapseLabel]}>Materials</Text>
          <Text style={styles.collapseSummary} numberOfLines={1}>{materialsSummary(materials)}</Text>
          <Ionicons name={materialsOpen ? 'chevron-up' : 'chevron-down'} size={16} color={C.textHint} />
        </TouchableOpacity>
        {materialsOpen ? (
        <View style={styles.card} testID="assistant-materials">
          {loading && !materials ? (
            <View style={styles.centered}><ActivityIndicator color={C.primary} /></View>
          ) : !materials ? (
            <Text style={styles.hintText}>No materials yet — sync the course first.</Text>
          ) : materials.length === 0 ? (
            <Text style={styles.hintText}>No materials in this course.</Text>
          ) : (
            materials.map((m, i) => {
              const meta = statusMeta(m.status)
              return (
                <View key={m.id} style={[styles.materialRow, i > 0 && styles.rowBorder]}>
                  <View style={styles.flex}>
                    <Text style={styles.materialTitle} numberOfLines={1}>{m.title}</Text>
                    <Text style={styles.materialMeta} numberOfLines={1}>
                      {m.section ? `${m.section} · ` : ''}{m.chunks} chunks
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: meta.bg }]}>
                    <Text style={[styles.badgeText, { color: meta.color }]}>{meta.label}</Text>
                  </View>
                </View>
              )
            })
          )}
        </View>
        ) : null}

        <View style={{ height: 20 }} />
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  syncBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.primary,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 4,
  },
  syncBtnText: { fontSize: 13, fontWeight: '700', color: '#fff' },
  btnDisabled: { opacity: 0.45 },
  beforeCard: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14, paddingVertical: 14 },
  beforeText: { flex: 1 },
  beforeTitle: { fontSize: 14, fontWeight: '700', color: C.text },
  beforeSub: { fontSize: 12, color: C.textSub, marginTop: 2 },
  collapseHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 16, paddingTop: 14, paddingBottom: 6 },
  collapseLabel: { paddingBottom: 0, marginBottom: 0, paddingTop: 0 },
  collapseSummary: { flex: 1, fontSize: 12, color: C.textHint },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: C.textHint,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    paddingHorizontal: 16,
    paddingTop: 14,
    marginBottom: 6,
  },
  card: {
    backgroundColor: C.card,
    borderRadius: 12,
    marginHorizontal: 16,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: C.border,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  cardTitle: { fontSize: 13, fontWeight: '700', color: C.text },
  materialRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  rowBorder: { borderTopWidth: 1, borderTopColor: C.border },
  materialTitle: { fontSize: 13, fontWeight: '600', color: C.text },
  materialMeta: { fontSize: 11, color: C.textSub, marginTop: 1 },
  badge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 11, fontWeight: '700' },
  trendList: { paddingBottom: 10 },
  trendRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5 },
  trendText: { flex: 1, fontSize: 13, color: C.text },
  trendCount: { fontSize: 12, fontWeight: '700', color: C.textSub },
  hintText: { fontSize: 13, color: C.textHint, textAlign: 'center', padding: 16 },
  centered: { alignItems: 'center', padding: 24 },
})
