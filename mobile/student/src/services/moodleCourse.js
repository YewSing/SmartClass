// A course's SPeCTRUM page in the app. No React here, so it runs under `npm test`.

const MODULE_ICONS = {
  resource: 'document-text-outline',
  folder: 'folder-outline',
  forum: 'chatbubbles-outline',
  assign: 'clipboard-outline',
  quiz: 'help-circle-outline',
  url: 'link-outline',
  page: 'reader-outline',
  label: 'information-circle-outline',
  book: 'book-outline',
  lesson: 'school-outline',
  feedback: 'thumbs-up-outline',
  choice: 'list-outline',
}

const MODULE_LABELS = {
  resource: 'File', folder: 'Folder', forum: 'Forum', assign: 'Assignment', quiz: 'Quiz', url: 'Link',
  page: 'Page', book: 'Book', lesson: 'Lesson', feedback: 'Feedback', choice: 'Choice',
}

export const moduleIcon = (type) => MODULE_ICONS[type] ?? 'cube-outline'
export const moduleLabel = (type) => MODULE_LABELS[type] ?? ''

// Labels are text placed on the course page, not something to open
export const isLabel = (mod) => mod?.type === 'label'

// What tapping a module does: open its file in the app, open it in SPeCTRUM, or nothing
export function moduleAction(mod) {
  if (!mod || isLabel(mod)) return null
  if (mod.file) return 'file'
  if (typeof mod.url === 'string' && /^https?:\/\/\S+$/i.test(mod.url)) return 'link'
  return null
}

export function fileSizeLabel(bytes) {
  const n = Number(bytes) || 0
  if (n <= 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

const EXT = { 'application/pdf': 'PDF', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
  'application/vnd.ms-powerpoint': 'PPT', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
  'application/msword': 'DOC' }

// "PDF · 2.4 MB"
export function fileMeta(file) {
  if (!file) return ''
  const ext = EXT[file.mimetype] ?? (file.name?.includes('.') ? file.name.split('.').pop().toUpperCase() : '')
  return [ext, fileSizeLabel(file.size)].filter(Boolean).join(' · ')
}

// Sections open by default: the first two with modules; the rest start folded
export function initiallyOpen(sections, count = 2) {
  return new Set((sections ?? []).filter(s => s.modules?.length).slice(0, count).map(s => s.id))
}
