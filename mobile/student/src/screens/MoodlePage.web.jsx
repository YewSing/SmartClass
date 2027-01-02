import { useEffect, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { createMoodleSsoHandoff } from '../services/api'
import { safeMoodlePageUrl } from '../services/moodlePage'
import { C } from '../theme'

export default function MoodlePage({ route, navigation }) {
  const { title = 'SPeCTRUM', url: rawUrl } = route.params ?? {}
  const url = safeMoodlePageUrl(rawUrl)
  const [handoffUrl, setHandoffUrl] = useState(null)
  const [loading, setLoading] = useState(true)
  const [timedOut, setTimedOut] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let active = true
    setHandoffUrl(null)
    if (!url) {
      setLoading(false)
      setError('This SPeCTRUM link is invalid.')
      return () => { active = false }
    }
    setLoading(true)
    setError(null)
    createMoodleSsoHandoff(url).then(({ handoff_url: nextUrl }) => {
      const safeUrl = safeMoodlePageUrl(nextUrl)
      if (!safeUrl) throw new Error('The Moodle sign-in handoff returned an invalid URL.')
      if (active) setHandoffUrl(safeUrl)
    }).catch((e) => {
      if (active) {
        setLoading(false)
        setError(e.message || 'Could not start Moodle sign-in.')
      }
    })
    return () => { active = false }
  }, [url])

  useEffect(() => {
    if (!handoffUrl || !loading) return undefined
    const timer = setTimeout(() => {
      setLoading(false)
      setTimedOut(true)
    }, 20000)
    return () => clearTimeout(timer)
  }, [handoffUrl, loading])

  const openInBrowserTab = () => {
    const tab = window.open('about:blank', '_blank')
    if (!tab) {
      setError('The browser blocked the new tab. Allow pop-ups and try again.')
      return
    }
    tab.opener = null
    createMoodleSsoHandoff(url).then(({ handoff_url: nextUrl }) => {
      const safeUrl = safeMoodlePageUrl(nextUrl)
      if (!safeUrl) throw new Error('The Moodle sign-in handoff returned an invalid URL.')
      tab.location.replace(safeUrl)
    }).catch((e) => {
      tab.close()
      setError(e.message || 'Could not start Moodle sign-in.')
    })
  }

  return (
    <View style={styles.screen}>
      <Topbar
        title={title}
        sub="SPeCTRUM"
        onBack={() => navigation.goBack()}
        right={url ? (
          <TouchableOpacity
            onPress={openInBrowserTab}
            disabled={!handoffUrl}
            testID="moodle-open-browser-tab"
            accessibilityRole="link"
            accessibilityLabel="Open SPeCTRUM in a new browser tab"
            style={styles.openTab}
          >
            <Ionicons name="open-outline" size={18} color={C.primary} />
            <Text style={styles.openTabText}>Open tab</Text>
          </TouchableOpacity>
        ) : null}
      />
      {!url || error ? (
        <View style={styles.center}>
          <Text style={styles.message}>{error || 'This SPeCTRUM link is invalid.'}</Text>
        </View>
      ) : (
        <View style={styles.frameContainer}>
          {handoffUrl ? (
            <iframe
              title={title}
              src={handoffUrl}
              style={styles.frame}
              onLoad={() => { setLoading(false); setTimedOut(false) }}
              allowFullScreen
            />
          ) : null}
          {loading ? (
            <View style={styles.loading} pointerEvents="none">
              <Text style={styles.message}>Loading SPeCTRUM…</Text>
            </View>
          ) : null}
          {timedOut ? (
            <View style={styles.error}>
              <Ionicons name="alert-circle-outline" size={34} color={C.textHint} />
              <Text style={styles.message}>
                SPeCTRUM has not confirmed that it loaded in the embedded view. Its security settings may block embedding.
              </Text>
              <TouchableOpacity style={styles.retry} onPress={openInBrowserTab} testID="moodle-open-browser-tab-error">
                <Text style={styles.retryText}>Open SPeCTRUM in a new tab</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  frameContainer: { flex: 1, position: 'relative' },
  frame: { flex: 1, width: '100%', height: '100%', border: 'none', backgroundColor: C.bg },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  error: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14, backgroundColor: C.bg },
  message: { fontSize: 14, color: C.textSub, textAlign: 'center' },
  retry: { backgroundColor: C.primary, borderRadius: 10, paddingHorizontal: 24, paddingVertical: 11 },
  retryText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  openTab: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 4 },
  openTabText: { fontSize: 12, fontWeight: '600', color: C.primary },
})
