// "Post announcement" from the lecturer's Home: a title and message for one class's course, posted to its
// SPeCTRUM news forum (with retries) and sent to the class's students as a notification (FR-217).
import { useEffect, useState } from 'react'
import { View, Text, TextInput, StyleSheet } from 'react-native'
import { IxSheet, Btn, ixStyles } from './InteractionParts'
import { Dropdown } from './PickerParts'
import * as api from '../services/api'
import { announcementForm, ANNOUNCEMENT_TITLE_MAX, ANNOUNCEMENT_MESSAGE_MAX } from '../services/announcements'

export default function AnnouncementSheet({ visible, classes, onClose, onPosted }) {
  const items = classes.map(c => ({ value: c.id, label: `${c.code} ${c.type === 'LECTURE' ? 'Lecture' : (c.label ?? 'Tutorial')}` }))
  const [occId, setOccId] = useState(null)
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!visible) return
    setOccId(cur => cur ?? items[0]?.value ?? null)
    setError(null)
  }, [visible])  // eslint-disable-line react-hooks/exhaustive-deps -- reset when opened

  const post = async () => {
    const form = announcementForm(title, message)
    if (form.error) { setError(form.error); return }
    if (occId == null) { setError('Choose a class.'); return }
    setBusy(true)
    try {
      const a = await api.postAnnouncement(occId, { ...form.body, post_to_moodle: true })
      setTitle('')
      setMessage('')
      onPosted(a)
    } catch (e) {
      setError(e.message || "Couldn't post the announcement.")
    } finally { setBusy(false) }
  }

  return (
    <IxSheet visible={visible} title="Post announcement" onClose={onClose} testID="announce-sheet">
      <View style={s.body}>
        <Text style={ixStyles.label}>Class</Text>
        <View style={s.pick}>
          <Dropdown value={occId} items={items} onChange={setOccId} testID="announce-class" />
        </View>
        <Text style={ixStyles.label}>Title</Text>
        <TextInput value={title} onChangeText={v => { setTitle(v); setError(null) }} style={ixStyles.input}
          maxLength={ANNOUNCEMENT_TITLE_MAX} placeholder="e.g. Room change for Thursday" testID="announce-title"
          accessibilityLabel="Announcement title" />
        <Text style={ixStyles.label}>Message</Text>
        <TextInput value={message} onChangeText={v => { setMessage(v); setError(null) }} multiline
          style={[ixStyles.input, s.message]} maxLength={ANNOUNCEMENT_MESSAGE_MAX} testID="announce-message"
          accessibilityLabel="Announcement message" />
        <Text style={ixStyles.meta}>Posted to the course's SPeCTRUM announcements and sent to the class's students.</Text>
        {error ? <Text style={ixStyles.formError} testID="announce-error">{error}</Text> : null}
        <Btn label={busy ? 'Posting…' : 'Post'} kind="primary" wide onPress={post} disabled={busy} testID="announce-post" />
      </View>
    </IxSheet>
  )
}

const s = StyleSheet.create({
  body: { gap: 10, paddingBottom: 8 },
  pick: { flexDirection: 'row' },
  message: { minHeight: 110, textAlignVertical: 'top' },
})
