import { useState, useEffect } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLecturer } from '../context/LecturerContext'
import { getSaveFolderLabel, forgetSaveFolder } from '../services/saveCsv'
import { IxSheet, Btn } from './InteractionParts'
import { C } from '../theme'

// The Analytics top bar's one Export (plan-shino.md S66, Shino 2026-12-11): a sheet with two choices.
// 1. "Export Attendance": M3's attendance report (FR-310), its title, summary and "Export CSV" button as before;
//    it only calls the context's exportCsv, M3's own export code is unchanged.
// 2. "This tab": the CSV of the analytics tab being viewed, for the chosen range (FR-707).
// `attendance` is the data M3's export takes ({ scope, id, filename, dateParams, subtitle, sessionCount,
// studentCount }); `tab` comes from tabExport() (null on a tab with no CSV); `onTab` downloads it.
export default function AnalyticsExportSheet({ visible, onClose, attendance, tab, rangeText, onTab }) {
  const { exportCsv } = useLecturer()
  const [busy, setBusy] = useState(null)        // 'attendance' | 'tab' | null
  const [folder, setFolder] = useState(null)

  useEffect(() => {
    if (visible) { setBusy(null); getSaveFolderLabel().then(setFolder).catch(() => setFolder(null)) }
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
  const exportTab = run('tab', () => onTab(tab))

  const plural = (n, word) => `${n} ${word}${n !== 1 ? 's' : ''}`

  return (
    <IxSheet visible={visible} title="Export" onClose={onClose} testID="analytics-export-sheet">
      <View style={s.block}>
        <Text style={s.title}>Export Attendance</Text>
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
                  <TouchableOpacity onPress={changeFolder} accessibilityRole="button" hitSlop={8}>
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
      </View>

      <View style={[s.block, s.second]}>
        <Text style={s.title}>This tab</Text>
        {tab ? (
          <>
            <Text style={s.sub} testID="analytics-export-tab">
              {`${tab.label} · ${tab.current ? 'the current list' : rangeText}`}
            </Text>
            <Btn label={busy === 'tab' ? 'Downloading…' : tab.button} icon="download-outline" kind="soft" wide
              onPress={exportTab} disabled={!!busy} testID="analytics-export" />
          </>
        ) : (
          <Text style={s.sub} testID="analytics-export-none">This tab has nothing to export.</Text>
        )}
      </View>
    </IxSheet>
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
  change: { fontSize: 13, fontWeight: '600', color: C.primary },
})
