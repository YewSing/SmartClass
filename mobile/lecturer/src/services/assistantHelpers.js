// Small pure helpers for the lecturer AI Assistant tab (kept out of the screen so they can be unit tested).

// What the collapsed Materials header shows: "34 files · all ready" / "34 files · 2 not ready"
export function materialsSummary(materials) {
  if (!materials) return ''
  if (materials.length === 0) return 'none yet'
  const problems = materials.filter(m => m.status !== 'indexed').length
  const files = `${materials.length} file${materials.length === 1 ? '' : 's'}`
  return problems ? `${files} · ${problems} not ready` : `${files} · all ready`
}

// The label on an answer about the app itself (FR-825): its text and icon, or null for other answers
export function appTag(msg) {
  if (msg?.source_type !== 'app') return null
  return msg.payload?.app === 'help'
    ? { label: 'App help', icon: 'help-buoy-outline' }
    : { label: 'From your SmartClass data', icon: 'server-outline' }
}

// When a chat was last used, for the chat history: "5 min ago", "3 h ago", then the date
export function timeAgo(iso, now = Date.now()) {
  const mins = Math.round((now - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs} h ago`
  return new Date(iso).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', timeZone: 'Asia/Kuala_Lumpur' })
}
