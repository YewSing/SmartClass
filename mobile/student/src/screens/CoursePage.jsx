import { useCallback, useEffect, useState } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, RefreshControl,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { useStudent } from '../context/StudentContext'
import * as api from '../services/api'
import { openCitedSource } from '../services/openSource'
import { moduleIcon, moduleLabel, isLabel, moduleAction, fileMeta, initiallyOpen } from '../services/moodleCourse'
import { C } from '../theme'

// A course's SPeCTRUM main page: its sections and what is in them
export default function CoursePage({ route, navigation }) {
  const { courseId, code, name } = route.params ?? {}
  const { state: { moodleVersion }, showToast } = useStudent()
  const [state, setState] = useState({ status: 'loading', data: null, error: null })
  const [open, setOpen] = useState(new Set())
  const [refreshing, setRefreshing] = useState(false)
  const [opening, setOpening] = useState(null)

  const load = useCallback(async () => {
    try {
      const data = await api.getMoodleCourse(courseId)
      setState({ status: 'ready', data, error: null })
      setOpen(prev => (prev.size ? prev : initiallyOpen(data.sections)))
    } catch (e) {
      setState(s => (s.data ? { ...s, error: e.message } : { status: 'error', data: null, error: e.message }))
    }
  }, [courseId])

  useEffect(() => { load() }, [load, moodleVersion])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }, [load])

  const toggle = (id) => setOpen(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const openModule = async (mod) => {
    const action = moduleAction(mod)
    if (action === 'link') {
      navigation.navigate('MoodlePage', { url: mod.url, title: mod.name })
      return
    }
    if (action !== 'file') return
    setOpening(mod.id)
    try {
      await openCitedSource({
        file_url: api.moodleFilePath(courseId, mod.id),
        material_id: `moodle-${courseId}-${mod.id}`,
        title: mod.name,
        open_page: 1,
      })
    } catch (e) {
      showToast(e.message, 'error')
    } finally {
      setOpening(null)
    }
  }

  const data = state.data
  const title = data?.course_code ?? code ?? 'Course'
  const sub = data?.course_name ?? name

  return (
    <View style={styles.screen}>
      <Topbar
        title={title}
        sub={sub}
        onBack={() => navigation.goBack()}
        right={data?.moodle_url ? (
          <TouchableOpacity
            onPress={() => navigation.navigate('MoodlePage', { url: data.moodle_url, title })}
            testID="course-open-moodle"
            accessibilityRole="link"
            accessibilityLabel="Open in SPeCTRUM"
            style={styles.iconTouch}
          >
            <Ionicons name="open-outline" size={20} color={C.primary} />
          </TouchableOpacity>
        ) : null}
      />

      {state.status === 'loading' ? (
        <View style={styles.center} testID="course-loading">
          <ActivityIndicator color={C.primary} />
          <Text style={styles.muted}>Loading the SPeCTRUM page…</Text>
        </View>
      ) : state.status === 'error' ? (
        <View style={styles.center} testID="course-error">
          <Ionicons name="cloud-offline-outline" size={32} color={C.textHint} />
          <Text style={styles.muted}>{state.error || "Couldn't load the course page."}</Text>
          <TouchableOpacity style={styles.retry} onPress={() => { setState({ status: 'loading', data: null, error: null }); load() }}
            testID="course-retry" accessibilityRole="button">
            <Text style={styles.retryText}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.body}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
          testID="course-page"
        >
          {state.error ? <Text style={styles.inlineError}>{state.error}</Text> : null}
          {data.sections.length === 0 ? (
            <Text style={styles.muted} testID="course-empty">Nothing on this course page yet.</Text>
          ) : data.sections.map(section => {
            const isOpen = open.has(section.id)
            return (
              <View key={section.id} style={styles.card} testID="course-section">
                <TouchableOpacity style={styles.sectionHead} onPress={() => toggle(section.id)}
                  accessibilityRole="button" accessibilityState={{ expanded: isOpen }}>
                  <View style={styles.flex1}>
                    <Text style={styles.sectionName}>{section.name}</Text>
                    <Text style={styles.sectionSub}>
                      {section.modules.filter(m => !isLabel(m)).length} item{section.modules.filter(m => !isLabel(m)).length === 1 ? '' : 's'}
                    </Text>
                  </View>
                  <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={C.gray400} />
                </TouchableOpacity>
                {isOpen ? (
                  <View>
                    {section.summary ? <Text style={styles.summary}>{section.summary}</Text> : null}
                    {section.modules.map(mod => (isLabel(mod) ? (
                      <Text key={mod.id} style={styles.label}>{mod.description || mod.name}</Text>
                    ) : (
                      <TouchableOpacity
                        key={mod.id}
                        style={styles.module}
                        onPress={() => openModule(mod)}
                        disabled={!moduleAction(mod) || opening === mod.id}
                        testID="course-module"
                        accessibilityRole={moduleAction(mod) === 'file' ? 'button' : 'link'}
                      >
                        <View style={styles.icon}>
                          <Ionicons name={moduleIcon(mod.type)} size={18} color={C.primary} />
                        </View>
                        <View style={styles.flex1}>
                          <Text style={styles.moduleName}>{mod.name}</Text>
                          <Text style={styles.moduleMeta}>
                            {[moduleLabel(mod.type), fileMeta(mod.file)].filter(Boolean).join(' · ')}
                          </Text>
                          {mod.description ? <Text style={styles.moduleDesc} numberOfLines={3}>{mod.description}</Text> : null}
                        </View>
                        {opening === mod.id
                          ? <ActivityIndicator size="small" color={C.primary} />
                          : moduleAction(mod) === 'link'
                            ? <Ionicons name="open-outline" size={16} color={C.gray400} />
                            : moduleAction(mod) === 'file'
                              ? <Ionicons name="eye-outline" size={16} color={C.gray400} />
                              : null}
                      </TouchableOpacity>
                    )))}
                  </View>
                ) : null}
              </View>
            )
          })}
          <View style={{ height: 24 }} />
        </ScrollView>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  flex1: { flex: 1 },
  body: { padding: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 32 },
  muted: { fontSize: 13, color: C.textSub, textAlign: 'center' },
  inlineError: { fontSize: 12, color: C.redDk, marginBottom: 8 },
  iconTouch: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -13 },
  retry: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  retryText: { fontSize: 13, fontWeight: '600', color: C.primary },
  card: {
    backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.border,
    paddingHorizontal: 14, paddingVertical: 4, marginBottom: 10,
  },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  sectionName: { fontSize: 15, fontWeight: '600', color: C.text },
  sectionSub: { fontSize: 12, color: C.textSub, marginTop: 2 },
  summary: { fontSize: 13, color: C.textSub, lineHeight: 19, paddingBottom: 8 },
  label: { fontSize: 13, color: C.text, lineHeight: 19, paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.border },
  module: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, minHeight: 48, borderTopWidth: 1, borderTopColor: C.border },
  icon: { width: 32, height: 32, borderRadius: 8, backgroundColor: C.blueLt, alignItems: 'center', justifyContent: 'center' },
  moduleName: { fontSize: 14, fontWeight: '500', color: C.text },
  moduleMeta: { fontSize: 12, color: C.textSub, marginTop: 2 },
  moduleDesc: { fontSize: 12, color: C.textSub, marginTop: 4, lineHeight: 17 },
})
