// Links that arrive from outside the app: a tapped push, or an email link that opens the app
// (smartclass-student://quizzes/7, smartclass-lecturer://...) or the lecturer app in a browser
// (?link=/quizzes/7). No React here, so it runs under `npm test`. The same file is in both apps.

// The app-relative path in such a URL, or null. Expo's own development addresses are not links.
export function linkFromUrl(url, scheme) {
  if (typeof url !== 'string') return null
  const own = `${scheme}:`
  if (url.toLowerCase().startsWith(own)) {
    const path = url.slice(own.length).replace(/^\/+/, '')
    return path && !path.startsWith('expo-development-client') ? `/${path}` : null
  }
  if (!/^https?:\/\//i.test(url)) return null
  const query = url.split('#')[0].split('?')[1] ?? ''
  for (const part of query.split('&')) {
    const [key, value = ''] = part.split('=')
    if (key !== 'link') continue
    try {
      const link = decodeURIComponent(value)
      return link.startsWith('/') ? link : null
    } catch { return null }
  }
  return null
}

// Holds the newest link until someone is signed in and the screens are there, then opens it once.
// `ready()` resolves to false when the screens didn't come up.
export function createLinkInbox({ open, ready }) {
  let pending = null
  let signedIn = false
  let running = false

  const run = async () => {
    if (running) return
    running = true
    try {
      while (pending && signedIn) {
        if (!(await ready())) break
        if (!signedIn || !pending) continue      // signed out meanwhile: keep it for the next sign-in
        const link = pending
        pending = null
        await open(link)
      }
    } finally { running = false }
  }

  return {
    receive(link) {
      if (!link) return Promise.resolve()
      pending = link
      return run()
    },
    setSignedIn(value) {
      signedIn = !!value
      return signedIn ? run() : Promise.resolve()
    },
  }
}

// One tap can be reported twice (by the listener and as the push that started the app): a filter that lets
// each push through once. Without a link a push opens the notification feed, which shows its full text.
export function createPushTaps(onLink) {
  let last = null
  return (response) => {
    const request = response?.notification?.request
    if (!request || (request.identifier && request.identifier === last)) return false
    last = request.identifier ?? null
    onLink(request.content?.data?.link || '/notifications')
    return true
  }
}
