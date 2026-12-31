import { useState, useEffect } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLecturer } from '../context/LecturerContext'
import { getSaveFolderLabel, forgetSaveFolder } from '../services/saveCsv'
import { EXPORT_CATEGORIES, defaultCategories, toggleCategory, toggleAll, allPicked, exportPlan } from '../services/analytics'
import { IxSheet, Btn } from './InteractionParts'
import { C } from '../theme'

// The Analytics top bar's one Export: a sheet with two parts.
// 1. "Export Attendance": M3's per-student, per-class attendance report (FR-309), its title, summary and
//    "Export CSV" and "Export PDF" (FR-313) buttons; it only calls the context's exportCsv / exportPdf.
// 2. "Analytics": categories with checkboxes (FR-707), the tab being viewed ticked on opening (Overview = All).
//    One ticked downloads its CSV, two or more one Excel file with a sheet per category, for the chosen range.
// `attendance` is the data M3's export takes ({ scope, id, filename, dateParams, subtitle, sessionCount,
// studentCount }); `onDownload(plan)` downloads an exportPlan().
export default function AnalyticsExportSheet({ visible, onClose, attendance, tabKey, code, params, rangeText, onDownload }) {
  const { exportCsv, exportPdf } = useLecturer()
  const [busy, setBusy] = useState(null)        // 'attendance' | 'attendance-pdf' | 'analytics' | null
  const [folder, setFolder] = useState(null)
  const [picked, setPicked] = useState(() => defaultCategories(tabKey))
  const plan = exportPlan(picked, code, params)

  useEffect(() => {
    if (visible) {
      setBusy(null)
      setPicked(defaultCategories(tabKey))
      getSaveFolderLabel().then(setFolder).catch(() => setFolder(null))
    }
  }, [visible])

  const changeFolder = async () => {
    await forgetSaveFolder()
    setFolder(null)
  }

  // Both close the sheet when done, also on failure: toasts show behind an open dialog
  const run = (kind, job) => async () => {
    if (busy) return
    setBusy(kind)
    try { await job() } catch { /* the toast is already shown */ } finally {
      setBusy(null)
      onClose()
    }
  }
  const exportAttendance = run('attendance', () => exportCsv(attendance))
  const exportAttendancePdf = run('attendance-pdf', () => exportPdf(attendance))
  const exportAnalytics = run('analytics', () => onDownload(plan))

  const plural = (n, word) => `${n} ${word}${n !== 1 ? 's' : ''}`

  return (
    <IxSheet visible={visible} title="Export" onClose={onClose} testID="analytics-export-sheet">
      <View style={s.block}>
        <Text style={s.title}>Export Attendance</Text>
        <Text style={s.sub}>The per-student, per-class attendance report</Text>
        <Text style={s.sub}>{attendance ? attendance.subtitle : 'Loading the attendance report…'}</Text>
        <View style={s.summary}>
          <View style={s.row}>
            <Ionicons name="calendar-outline" size={16} color={C.primary} />
            <Text style={s.rowText}>{attendance?.sessionCount != null ? plural(attendance.sessionCount, 'session') : '—'}</Text>
          </View>
          <View style={s.row}>
            <Ionicons name="people-outline" size={16} color={C.primary} />
            <Text style={s.rowText}>{attendance?.studentCount != null ? `${attendance.studentCount} students enrolled` : '—'}</Text>
          </View>
          {Platform.OS === 'android' ? (
            <View style={s.row}>
              <Ionicons name="folder-outline" size={16} color={C.primary} />
              {folder ? (
                <>
                  <Text style={[s.rowText, s.flex1]}>Saves to {folder}</Text>
                  <TouchableOpacity onPress={changeFolder} accessibilityRole="button" style={s.changeTouch}>
                    <Text style={s.change}>Change</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <Text style={[s.rowText, s.flex1]}>
                  Next, choose where to save. Android doesn't allow Download itself, so create a folder inside it, such as SmartClass.
                </Text>
              )}
            </View>
          ) : null}
        </View>
        <Btn label={busy === 'attendance' ? 'Exporting…' : 'Export CSV'} icon="download-outline" kind="primary" wide
          onPress={exportAttendance} disabled={!attendance || !!busy} testID="analytics-attendance-csv" />
        <Btn label={busy === 'attendance-pdf' ? 'Exporting…' : 'Export PDF'} icon="document-text-outline" kind="primary" wide
          onPress={exportAttendancePdf} disabled={!attendance || !!busy} testID="analytics-attendance-pdf" />
      </View>

      <View style={[s.block, s.second]}>
        <Text style={s.title}>Analytics</Text>
        <Text style={s.sub} testID="analytics-export-range">
          {`${rangeText} · one category downloads a CSV, several one Excel file`}
        </Text>
        <View style={s.list}>
          <Check label="All" checked={allPicked(picked)} onPress={() => setPicked(toggleAll)}
            testID="analytics-export-all" strong />
          {EXPORT_CATEGORIES.map(c => (
            <Check key={c.key} label={c.label} sub={c.sub} checked={picked.includes(c.key)}
              onPress={() => setPicked(p => toggleCategory(p, c.key))} testID={`analytics-export-cat-${c.key}`} />
          ))}
        </View>
        {plan ? null : <Text style={s.sub} testID="analytics-export-none">Tick at least one category.</Text>}
        <Btn label={busy === 'analytics' ? 'Downloading…' : plan?.button ?? 'Download'} icon="download-outline"
          kind="soft" wide onPress={exportAnalytics} disabled={!plan || !!busy} testID="analytics-export" />
      </View>
    </IxSheet>
  )
}

function Check({ label, sub, checked, onPress, testID, strong }) {
  return (
    <TouchableOpacity style={s.check} onPress={onPress} testID={testID} accessibilityRole="checkbox"
      accessibilityState={{ checked }} aria-checked={checked} accessibilityLabel={sub ? `${label}: ${sub}` : label}>
      <View style={[s.box, checked && s.boxOn]}>
        {checked ? <Ionicons name="checkmark" size={12} color="#fff" /> : null}
      </View>
      <View style={s.flex1}>
        <Text style={[s.checkLabel, strong && s.checkStrong]}>{label}</Text>
        {sub ? <Text style={s.checkSub}>{sub}</Text> : null}
      </View>
    </TouchableOpacity>
  )
}

const s = StyleSheet.create({
  flex1: { flex: 1 },
  block: { gap: 8, paddingBottom: 4 },
  second: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 14, marginTop: 14 },
  title: { fontSize: 16, fontWeight: '600', color: C.text },
  sub: { fontSize: 13, color: C.textSub },
  summary: { backgroundColor: C.gray50, borderRadius: 10, padding: 12, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowText: { fontSize: 13, color: C.text },
  changeTouch: { minHeight: 48, justifyContent: 'center', paddingLeft: 12 },
  change: { fontSize: 13, fontWeight: '600', color: C.primary },
  list: { borderWidth: 1, borderColor: C.border, borderRadius: 10, overflow: 'hidden' },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12,
    borderBottomWidth: 1, borderBottomColor: C.border, backgroundColor: '#fff' },
  box: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: C.border, alignItems: 'center',
    justifyContent: 'center', backgroundColor: '#fff' },
  boxOn: { backgroundColor: C.primary, borderColor: C.primary },
  checkLabel: { fontSize: 14, color: C.text },
  checkStrong: { fontWeight: '600' },
  checkSub: { fontSize: 12, color: C.textSub, marginTop: 1 },
})
