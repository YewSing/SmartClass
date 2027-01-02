import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, Linking, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { WebView } from 'react-native-webview'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { createMoodleSsoHandoff } from '../services/api'
import { isMoodleLoginUrl, safeMoodlePageUrl } from '../services/moodlePage'
import { C } from '../theme'

export default function MoodlePage({ route, navigation }) {
  const { title = 'SPeCTRUM', url: rawUrl } = route.params ?? {}
  const url = safeMoodlePageUrl(rawUrl)
  const webView = useRef(null)
  const [handoffUrl, setHandoffUrl] = useState(null)
  const [canGoBack, setCanGoBack] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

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
  }, [url, attempt])

  useEffect(() => {
    if (!loading || !url) return undefined
    const timer = setTimeout(() => {
      setLoading(false)
      setError(Platform.OS === 'web'
        ? 'SPeCTRUM did not finish loading inside SmartClass. The Moodle site or its sign-in page may block being embedded in another website.'
        : 'SPeCTRUM took too long to respond.')
    }, Platform.OS === 'web' ? 12000 : 25000)
    return () => clearTimeout(timer)
  }, [loading, url, attempt])

  useEffect(() => {
    if (!canGoBack) return undefined
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!webView.current || !canGoBack) return false
      webView.current.goBack()
      return true
    })
    return () => subscription.remove()
  }, [canGoBack])

  const retry = () => {
    setError(null)
    setLoading(true)
    setAttempt(value => value + 1)
  }

  const networkHint = url && ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)
    && Platform.OS !== 'web'
    ? ' This link uses localhost, which points to the phone itself. Set MOODLE_PUBLIC_URL to a host address reachable from the phone.'
    : ''

  const openInBrowserTab = () => {
    Linking.openURL(url).catch(() => {
      setError('The browser could not open this SPeCTRUM link.')
    })
  }

  const shouldStartMoodleNavigation = ({ url: nextUrl }) => {
    if (!safeMoodlePageUrl(nextUrl)) return false
    if (isMoodleLoginUrl(nextUrl)) {
      setLoading(false)
      setError('SPeCTRUM did not sign in with the Moodle account linked to SmartClass. Manual Moodle login is blocked here to prevent using a different account. Try again or check the SSO setup.')
      return false
    }
    return true
  }

  return (
    <View style={styles.screen}>
      <Topbar
        title={title}
        sub="SPeCTRUM"
        onBack={() => navigation.goBack()}
        right={Platform.OS === 'web' ? (
          <TouchableOpacity
            onPress={openInBrowserTab}
            testID="moodle-open-browser-tab"
            accessibilityRole="link"
            accessibilityLabel="Open SPeCTRUM in a new browser tab"
            style={styles.openTab}
          >
            <Ionicons name="open-outline" size={18} color={C.primary} />
            <Text style={styles.openTabText}>Open tab</Text>
          </TouchableOpacity>
        ) : canGoBack ? (
          <TouchableOpacity
            onPress={() => webView.current?.goBack()}
            testID="moodle-webview-back"
            accessibilityRole="button"
            accessibilityLabel="Back in SPeCTRUM"
            style={styles.iconTouch}
          >
            <Ionicons name="arrow-back" size={20} color={C.primary} />
          </TouchableOpacity>
        ) : null}
      />
      {!url ? (
        <View style={styles.center}>
          <Text style={styles.message}>{error}</Text>
        </View>
      ) : (
        <View style={styles.viewer}>
          {handoffUrl ? (
            <WebView
              key={attempt}
              ref={webView}
              testID="moodle-webview"
              source={{ uri: handoffUrl }}
              originWhitelist={['http://*', 'https://*']}
              onShouldStartLoadWithRequest={shouldStartMoodleNavigation}
              onNavigationStateChange={({ canGoBack: canReturn }) => setCanGoBack(canReturn)}
              onLoadStart={() => { setLoading(true); setError(null) }}
              onLoadEnd={() => setLoading(false)}
              onError={({ nativeEvent }) => {
                setLoading(false)
                setError(nativeEvent.description || 'SPeCTRUM could not be loaded.')
              }}
              onHttpError={({ nativeEvent }) => {
                setLoading(false)
                setError(`SPeCTRUM returned HTTP ${nativeEvent.statusCode}.`)
              }}
              onRenderProcessGone={() => {
                setLoading(false)
                setError('The browser view stopped unexpectedly. Please try again.')
              }}
              javaScriptEnabled
              domStorageEnabled
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              setSupportMultipleWindows={false}
              allowsBackForwardNavigationGestures
            />
          ) : null}
          {loading && !error ? (
            <View style={styles.loading} pointerEvents="none">
              <ActivityIndicator size="large" color={C.primary} />
              <Text style={styles.message}>Loading SPeCTRUM…</Text>
            </View>
          ) : null}
          {error ? (
            <View style={styles.error}>
              <Ionicons name="cloud-offline-outline" size={34} color={C.textHint} />
              <Text style={styles.message}>{error}{networkHint}</Text>
              {Platform.OS === 'web' ? (
                <TouchableOpacity style={styles.retry} onPress={openInBrowserTab} testID="moodle-open-browser-tab-error">
                  <Text style={styles.retryText}>Open SPeCTRUM in a new tab</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity style={styles.retry} onPress={retry} testID="moodle-webview-retry">
                  <Text style={styles.retryText}>Try again</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : null}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  viewer: { flex: 1 },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: C.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  error: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14, backgroundColor: C.bg },
  message: { fontSize: 14, color: C.textSub, textAlign: 'center' },
  retry: { backgroundColor: C.primary, borderRadius: 10, paddingHorizontal: 24, paddingVertical: 11 },
  retryText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  iconTouch: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -13 },
  openTab: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 4 },
  openTabText: { fontSize: 12, fontWeight: '600', color: C.primary },
})
