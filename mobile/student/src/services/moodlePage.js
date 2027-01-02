export function safeMoodlePageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null
    return url.href
  } catch {
    return null
  }
}

export function isMoodleLoginUrl(value) {
  const safeUrl = safeMoodlePageUrl(value)
  if (!safeUrl) return false
  const path = new URL(safeUrl).pathname.replace(/\/+$/, '')
  return path.endsWith('/login') || path.endsWith('/login/index.php')
}
