import { useCallback, useEffect, useRef, useState } from 'react'
import {
  View, Text, TextInput, TouchableOpacity, FlatList, ScrollView, StyleSheet, ActivityIndicator, KeyboardAvoidingView,
  Keyboard, Modal, Platform, useWindowDimensions,
} from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import MarkdownText from '../components/MarkdownText'
import { Sheet, ModalTitle, BtnOutline, BtnPrimary, BtnDanger, BtnRow } from '../components/Modals'
import { useLecturer } from '../context/LecturerContext'
import { useWideLayout } from '../hooks/useWideLayout'
import {
  createLecturerSession, deleteLecturerSession, getAssistantCourses, getLecturerMessages, getLecturerSessions,
  renameLecturerSession, sendLecturerMessage,
} from '../services/api'
import { appTag, timeAgo } from '../services/assistantHelpers'
import { openAtLabel, openLecturerSource } from '../services/openSource'
import { bubbleTextWidth } from '../services/bubbleWidth'
import { C } from '../theme'

function CitationChips({ citations, onOpen }) {
  return (
    <View style={styles.chips}>
      {citations.map(c => (
        <TouchableOpacity key={c.n} style={styles.chip} onPress={() => onOpen(c)} testID="lecturer-citation">
          <Text style={styles.chipNum}>[{c.n}]</Text>
          <Text style={styles.chipText} numberOfLines={1}>{c.title} · {openAtLabel(c)}</Text>
          <Ionicons name="open-outline" size={13} color={C.primary} />
        </TouchableOpacity>
      ))}
    </View>
  )
}

function UserMessage({ content }) {
  const { width: windowWidth } = useWindowDimensions()
  const [measured, setMeasured] = useState(null)
  const fixed = Platform.OS !== 'web' && measured !== null
  return (
    <View style={[styles.bubble, styles.userBubble]}>
      <Text
        style={[styles.userText, fixed && { width: bubbleTextWidth(measured, windowWidth) }]}
        onLayout={e => { if (measured === null) setMeasured(e.nativeEvent.layout.width) }}
      >
        {content}
      </Text>
    </View>
  )
}

function Message({ msg, onOpenCitation }) {
  if (msg.role === 'user') return <UserMessage content={msg.content} />
  const tag = appTag(msg)
  return (
    <View style={[styles.bubble, styles.botBubble]}>
      {tag ? (
        <View style={styles.appTag} testID="app-answer-tag">
          <Ionicons name={tag.icon} size={12} color={C.blueDk} />
          <Text style={styles.appTagText}>{tag.label}</Text>
        </View>
      ) : null}
      {msg.source_type === 'general' ? (
        <View style={styles.generalTag}>
          <Ionicons name="globe-outline" size={12} color={C.orangeDk} />
          <Text style={styles.generalText}>General knowledge · not from your course materials</Text>
        </View>
      ) : null}
      <MarkdownText>{msg.content}</MarkdownText>
      {msg.citations?.length ? <CitationChips citations={msg.citations} onOpen={onOpenCitation} /> : null}
    </View>
  )
}

function CoursePicker({ visible, courses, value, onPick, onClose }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose}>
        <View style={styles.picker}>
          <ScrollView>
            {courses.map(c => (
              <TouchableOpacity
                key={c.id}
                style={[styles.option, c.id === value && styles.rowActive]}
                onPress={() => onPick(c.id)}
              >
                <Text style={[styles.optionText, c.id === value && styles.optionTextActive]}>{`${c.code} — ${c.name}`}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </TouchableOpacity>
    </Modal>
  )
}

function HistoryPanel({ visible, sessions, courses, currentId, loading, onOpen, onNew, onOptions, onClose }) {
  const insets = useSafeAreaInsets()
  const codeOf = (id) => courses.find(c => c.id === id)?.code ?? ''
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.panelBackdrop}>
        <View style={[styles.panel, { paddingTop: insets.top + 12 }]}>
          <View style={styles.panelHead}>
            <Text style={styles.panelTitle}>Chats</Text>
            <TouchableOpacity onPress={onClose} accessibilityLabel="Close chats" hitSlop={HIT}>
              <Ionicons name="close" size={22} color={C.text} />
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={styles.newChatBtn} onPress={onNew} testID="lecturer-new-chat">
            <Ionicons name="add" size={18} color="#fff" />
            <Text style={styles.newChatText}>New chat</Text>
          </TouchableOpacity>
          {loading && !sessions.length ? <ActivityIndicator style={{ marginTop: 20 }} color={C.primary} /> : null}
          <ScrollView>
            {!loading && !sessions.length ? <Text style={styles.panelEmpty}>No chats yet.</Text> : null}
            {sessions.map(s => (
              <View key={s.id} style={[styles.panelRow, s.id === currentId && styles.rowActive]}>
                <TouchableOpacity
                  style={styles.panelRowMain}
                  onPress={() => onOpen(s)}
                  onLongPress={() => onOptions(s)}
                  testID="history-row"
                >
                  <Text style={styles.panelRowTitle} numberOfLines={1}>{s.title || 'Untitled chat'}</Text>
                  <Text style={styles.panelRowMeta}>{codeOf(s.course_id)} · {timeAgo(s.updated_at)}</Text>
                </TouchableOpacity>
                {/* A long press isn't obvious with a mouse, so the browser has a button too */}
                {Platform.OS === 'web' ? (
                  <TouchableOpacity
                    style={styles.iconBtn} onPress={() => onOptions(s)} accessibilityLabel="Chat options" testID="history-options"
                  >
                    <Ionicons name="ellipsis-horizontal" size={18} color={C.textSub} />
                  </TouchableOpacity>
                ) : null}
              </View>
            ))}
            {sessions.length && Platform.OS !== 'web'
              ? <Text style={styles.panelHint}>Long-press a chat to rename or delete it.</Text> : null}
          </ScrollView>
        </View>
        <TouchableOpacity style={styles.flex} activeOpacity={1} onPress={onClose} accessibilityLabel="Close chats" />
      </View>
    </Modal>
  )
}

function SheetOption({ label, icon, onPress, danger, testID }) {
  return (
    <TouchableOpacity style={styles.sheetOption} onPress={onPress} testID={testID}>
      <Ionicons name={icon} size={20} color={danger ? C.red : C.text} />
      <Text style={[styles.sheetOptionText, danger && { color: C.red }]}>{label}</Text>
    </TouchableOpacity>
  )
}

const HIT = { top: 10, bottom: 10, left: 10, right: 10 }

// The AI Assistant tab: a private chat over the materials of a course they teach (FR-815)
export default function LecturerAssistant({ navigation }) {
  const { showToast } = useLecturer()
  const insets = useSafeAreaInsets()
  const wide = useWideLayout()
  const [courses, setCourses] = useState(null)         // null while loading
  const [coursesFailed, setCoursesFailed] = useState(false)
  const [courseId, setCourseId] = useState(null)
  const [sessionId, setSessionId] = useState(null)
  const [messages, setMessages] = useState([])
  const [loadingChat, setLoadingChat] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sessions, setSessions] = useState([])
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [chatSheet, setChatSheet] = useState(null)     // { mode: 'options' | 'rename' | 'delete', session }
  const [newTitle, setNewTitle] = useState('')
  const listRef = useRef(null)
  // Each chat shown gets its own number, so a late reply can't land in the wrong one
  const chatRef = useRef(0)
  const lastChatRef = useRef(0)
  // Session id -> { chat, messages } while its answer is on the way: the server saves a question only
  // with its answer, so going back to that chat shows it from here
  const waitingRef = useRef(new Map())
  const coursesRef = useRef(null)
  const courseIdRef = useRef(null)
  courseIdRef.current = courseId

  const course = courses?.find(c => c.id === courseId) ?? null
  const started = messages.length > 0 || loadingChat

  const loadCourses = useCallback(async () => {
    setCoursesFailed(false)
    try {
      const list = await getAssistantCourses()
      coursesRef.current = list
      setCourses(list)
    } catch (e) {
      if (coursesRef.current) return   // a quiet refresh: keep the list already shown
      setCoursesFailed(true)
      showToast(e.message, 'error')
    }
  }, [showToast])

  // Every time the tab is opened, so a course just added or removed shows without a restart
  useFocusEffect(useCallback(() => { loadCourses() }, [loadCourses]))

  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => listRef.current?.scrollToEnd({ animated: true }))
    return () => sub.remove()
  }, [])

  const showEmptyChat = useCallback(() => {
    lastChatRef.current += 1
    chatRef.current = lastChatRef.current
    setSessionId(null)
    setMessages([])
    setSending(false)
    setLoadingChat(false)
  }, [])

  const newChat = () => {
    showEmptyChat()
    setDraft('')
    setHistoryOpen(false)
  }

  // Pressing the AI Assistant tab always gives a new chat; the one left is in the history. What is typed
  // in a chat that hasn't started stays.
  const tabPressRef = useRef(null)
  tabPressRef.current = () => { if (started) newChat() }
  useEffect(() => navigation.getParent()?.addListener('tabPress', () => tabPressRef.current()), [navigation])

  // The first course, also when the one shown is no longer theirs
  useEffect(() => {
    if (!courses || courses.some(c => c.id === courseId)) return
    showEmptyChat()
    setCourseId(courses[0]?.id ?? null)
  }, [courses, courseId, showEmptyChat])

  const openHistory = async () => {
    setHistoryOpen(true)
    setLoadingSessions(true)
    try {
      const list = await getLecturerSessions()
      // Only courses they still teach. A chat gets its title with its first answer: one still waiting
      // shows its question, and one left empty by a failed question is not listed
      setSessions(list
        .filter(s => courses.some(c => c.id === s.course_id))
        .map(s => ({ ...s, title: s.title ?? waitingRef.current.get(s.id)?.messages[0].content }))
        .filter(s => s.title))
    } catch (e) { showToast(e.message, 'error') } finally { setLoadingSessions(false) }
  }

  const openSession = async (s) => {
    if (s.id === sessionId) { setHistoryOpen(false); return }
    newChat()
    setCourseId(s.course_id)
    const waiting = waitingRef.current.get(s.id)
    if (waiting) {
      chatRef.current = waiting.chat
      setSessionId(s.id)
      setMessages(waiting.messages)
      setSending(true)
      return
    }
    const chat = chatRef.current
    setLoadingChat(true)
    try {
      const history = await getLecturerMessages(s.id)
      if (chat !== chatRef.current) return
      setSessionId(s.id)
      setMessages(history)
    } catch (e) {
      if (chat === chatRef.current) showToast(e.message, 'error')
    } finally {
      if (chat === chatRef.current) setLoadingChat(false)
    }
  }

  const pickCourse = (id) => {
    setPickerOpen(false)
    if (id === courseId) return
    showEmptyChat()   // a chat belongs to one course; what is typed but not sent stays
    setCourseId(id)
  }

  const send = async (text) => {
    const question = text.trim()
    if (!question || sending || loadingChat || !courseId) return
    const chat = chatRef.current
    const current = () => chat === chatRef.current
    setSending(true)
    setDraft('')
    const pending = { id: `pending-${Date.now()}`, role: 'user', content: question }
    setMessages(list => [...list, pending])
    let id = sessionId
    try {
      if (!id) {                       // a chat is only created once something is sent
        id = (await createLecturerSession(courseId)).id
        if (current()) setSessionId(id)
      }
      waitingRef.current.set(id, { chat, messages: [...messages, pending] })
      const reply = await sendLecturerMessage(id, question)
      if (current()) setMessages(list => [...list, reply])
    } catch (e) {
      showToast(e.message, 'error')
      if (!current()) {   // the chat was left meanwhile: keep the question at hand, unless another is being typed
        if (courseIdRef.current === courseId) setDraft(d => d || question)
        return
      }
      setMessages(list => list.filter(m => m.id !== pending.id))
      setDraft(question)
    } finally {
      waitingRef.current.delete(id)
      if (current()) setSending(false)
    }
  }

  // A citation opens the file itself at the cited page or slide (no in-between screen)
  const openCitation = async (citation) => {
    try {
      await openLecturerSource(citation)
    } catch (e) {
      showToast(e.message, 'error')
    }
  }

  const openInsights = () => navigation.navigate('AssistantInsights', { courseId, courseCode: course.code })

  const closeSheet = () => setChatSheet(null)
  const deleteChat = async () => {
    const s = chatSheet.session
    try {
      await deleteLecturerSession(s.id)
      setSessions(list => list.filter(x => x.id !== s.id))
      if (s.id === sessionId) newChat()
      closeSheet()
    } catch (e) { showToast(e.message, 'error') }
  }
  const saveRename = async () => {
    const title = newTitle.trim()
    if (!title) return
    try {
      const updated = await renameLecturerSession(chatSheet.session.id, title)
      setSessions(list => list.map(s => (s.id === updated.id ? { ...s, title: updated.title } : s)))
      closeSheet()
    } catch (e) { showToast(e.message, 'error') }
  }

  let body
  if (courses === null) {
    body = coursesFailed ? (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>Your courses couldn't be loaded.</Text>
        <TouchableOpacity style={styles.suggestion} onPress={loadCourses} testID="assistant-retry">
          <Text style={styles.suggestionText}>Try again</Text>
        </TouchableOpacity>
      </View>
    ) : <ActivityIndicator style={{ marginTop: 60 }} color={C.primary} />
  } else if (!course) {
    body = <View style={styles.empty}><Text style={styles.emptyText}>You don't teach any course yet.</Text></View>
  } else if (loadingChat) {
    body = <ActivityIndicator style={{ marginTop: 60 }} color={C.primary} />
  } else if (!started) {
    body = (
      <>
        {/* Only in a new, empty chat: it goes away with the first question (it stays on Insights) */}
        <TouchableOpacity
          style={styles.beforeBtn}
          testID="assistant-before-class"
          accessibilityRole="button"
          onPress={() => navigation.navigate('BeforeClass', { courseId, courseCode: course.code })}
        >
          <Ionicons name="bulb-outline" size={15} color={C.primary} />
          <Text style={styles.beforeText}>Before next class</Text>
        </TouchableOpacity>
        <ScrollView contentContainerStyle={styles.empty} keyboardShouldPersistTaps="handled">
          <Ionicons name="sparkles-outline" size={32} color={C.primary} />
          <Text style={styles.emptyTitle}>Ask about {course.code}</Text>
          <Text style={styles.emptyText} testID={course.appAnswers ? 'lecturer-app-hint' : undefined}>
            {course.appAnswers
              ? 'Your materials, class attendance or how to use the app.'
              : 'See exactly what your students are told, with the same citations. Tap a source to open it.'}
          </Text>
          {course.appAnswers ? (
            <TouchableOpacity
              style={styles.suggestion} onPress={() => send('Who has low attendance?')}
              accessibilityRole="button" testID="suggest-low-attendance"
            >
              <Text style={styles.suggestionText}>Who has low attendance?</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={styles.suggestion} onPress={openInsights} accessibilityRole="button" testID="suggest-insights"
          >
            <Text style={styles.suggestionText}>What do students ask about?</Text>
          </TouchableOpacity>
        </ScrollView>
      </>
    )
  } else {
    body = (
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={m => String(m.id)}
        renderItem={({ item }) => <Message msg={item} onOpenCitation={openCitation} />}
        contentContainerStyle={[styles.list, sending && styles.listWhileSending]}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
      />
    )
  }

  const canSend = !!draft.trim() && !sending && !loadingChat && !!course

  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      <View style={[styles.topBar, { paddingTop: insets.top + 6 }]}>
        <View style={styles.topSide}>
          <TouchableOpacity
            onPress={openHistory} style={styles.iconBtn} hitSlop={HIT} disabled={!courses}
            accessibilityLabel="Chat history" testID="assistant-history"
          >
            <Ionicons name="time-outline" size={24} color={C.text} />
          </TouchableOpacity>
        </View>
        {course ? (
          <TouchableOpacity style={styles.course} onPress={() => setPickerOpen(true)} testID="assistant-course-picker">
            <Text style={styles.courseText} numberOfLines={1}>{wide ? `${course.code} — ${course.name}` : course.code}</Text>
            <Ionicons name="chevron-down" size={14} color={C.textSub} />
          </TouchableOpacity>
        ) : null}
        <View style={[styles.topSide, styles.topRight]}>
          <TouchableOpacity
            onPress={openInsights} disabled={!course} style={[styles.insightsBtn, !course && styles.disabled]}
            accessibilityRole="button" testID="assistant-insights"
          >
            <Ionicons name="stats-chart-outline" size={16} color={C.primary} />
            <Text style={styles.insightsText}>Insights</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.body}>
        {body}
        {sending ? (
          <View style={styles.thinking} testID="lecturer-thinking" pointerEvents="none">
            <ActivityIndicator size="small" color={C.primary} />
            <Text style={styles.thinkingText}>Drafting answer…</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.inputBar}>
        <TextInput
          testID="lecturer-ask-input"
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder="Ask a question…"
          placeholderTextColor={C.textHint}
          multiline
          maxLength={2000}
          editable={!!course}
        />
        <TouchableOpacity
          style={[styles.sendBtn, !canSend && styles.disabled]}
          onPress={() => send(draft)}
          disabled={!canSend}
          accessibilityLabel="Send"
          testID="lecturer-ask-send"
        >
          <Ionicons name="send" size={18} color="#fff" />
        </TouchableOpacity>
      </View>

      <CoursePicker
        visible={pickerOpen} courses={courses ?? []} value={courseId}
        onPick={pickCourse} onClose={() => setPickerOpen(false)}
      />
      <HistoryPanel
        visible={historyOpen} sessions={sessions} courses={courses ?? []} currentId={sessionId} loading={loadingSessions}
        onOpen={openSession} onNew={newChat} onClose={() => setHistoryOpen(false)}
        onOptions={(session) => setChatSheet({ mode: 'options', session })}
      />
      <Sheet visible={!!chatSheet} onClose={closeSheet}>
        {chatSheet?.mode === 'options' ? (
          <>
            <ModalTitle>{chatSheet.session.title || 'Untitled chat'}</ModalTitle>
            <SheetOption
              label="Rename" icon="create-outline" testID="chat-rename"
              onPress={() => { setNewTitle(chatSheet.session.title ?? ''); setChatSheet({ ...chatSheet, mode: 'rename' }) }}
            />
            <SheetOption
              label="Delete" icon="trash-outline" danger testID="chat-delete"
              onPress={() => setChatSheet({ ...chatSheet, mode: 'delete' })}
            />
          </>
        ) : chatSheet?.mode === 'rename' ? (
          <>
            <ModalTitle>Rename chat</ModalTitle>
            <TextInput
              testID="rename-input"
              style={styles.renameInput}
              value={newTitle}
              onChangeText={setNewTitle}
              maxLength={255}
              autoFocus
              selectTextOnFocus
              placeholder="Chat name"
              placeholderTextColor={C.textHint}
              onSubmitEditing={saveRename}
            />
            <BtnRow>
              <BtnOutline label="Cancel" onPress={closeSheet} />
              <BtnPrimary label="Save" onPress={saveRename} disabled={!newTitle.trim()} testID="rename-save" />
            </BtnRow>
          </>
        ) : chatSheet?.mode === 'delete' ? (
          <>
            <ModalTitle>Delete chat?</ModalTitle>
            <Text style={styles.deleteText}>
              "{chatSheet.session.title || 'Untitled chat'}" and everything in it will be deleted.
            </Text>
            <BtnRow>
              <BtnOutline label="Cancel" onPress={closeSheet} />
              <BtnDanger label="Delete" icon="trash-outline" onPress={deleteChat} testID="chat-delete-confirm" />
            </BtnRow>
          </>
        ) : null}
      </Sheet>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  disabled: { opacity: 0.4 },
  topBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 6,
    backgroundColor: C.card, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  // Both sides take the same room, so the course stays in the middle
  topSide: { flex: 1, flexDirection: 'row' },
  topRight: { justifyContent: 'flex-end' },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  course: {
    flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minHeight: 36,
    paddingHorizontal: 14, borderRadius: 18, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border,
  },
  courseText: { fontSize: 14, fontWeight: '600', color: C.text, flexShrink: 1 },
  insightsBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 40, paddingHorizontal: 6 },
  insightsText: { fontSize: 14, fontWeight: '600', color: C.primary },
  beforeBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-end', marginTop: 10, marginRight: 12,
    minHeight: 38, paddingHorizontal: 14, borderRadius: 19,
    backgroundColor: C.card, borderWidth: 1, borderColor: C.primary,
  },
  beforeText: { fontSize: 13, fontWeight: '600', color: C.primary },
  suggestion: {
    minHeight: 40, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 20, marginTop: 4,
    backgroundColor: C.card, borderWidth: 1, borderColor: C.border,
  },
  suggestionText: { fontSize: 14, color: C.text },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  picker: { width: '100%', maxWidth: 480, maxHeight: 360, backgroundColor: C.card, borderRadius: 14, padding: 8 },
  option: { paddingHorizontal: 14, paddingVertical: 14, borderRadius: 8 },
  optionText: { fontSize: 14, color: C.text },
  optionTextActive: { color: C.primary, fontWeight: '700' },
  rowActive: { backgroundColor: C.blueLt },
  panelBackdrop: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.35)' },
  panel: { width: '82%', maxWidth: 360, backgroundColor: C.card, paddingHorizontal: 14 },
  panelHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  panelTitle: { fontSize: 18, fontWeight: '700', color: C.text },
  newChatBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: C.primary, borderRadius: 10, paddingVertical: 10, marginBottom: 10,
  },
  newChatText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  panelEmpty: { fontSize: 13, color: C.textSub, textAlign: 'center', marginTop: 20 },
  panelRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 8 },
  panelRowMain: { flex: 1, paddingVertical: 10, paddingHorizontal: 8 },
  panelRowTitle: { fontSize: 14, fontWeight: '600', color: C.text },
  panelRowMeta: { fontSize: 12, color: C.textSub, marginTop: 2 },
  panelHint: { fontSize: 11, color: C.textHint, textAlign: 'center', marginVertical: 12 },
  sheetOption: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  sheetOptionText: { fontSize: 15, color: C.text },
  renameInput: {
    borderWidth: 1.5, borderColor: C.border, borderRadius: 10, padding: 12, marginVertical: 12,
    fontSize: 14, color: C.text, backgroundColor: C.bg,
  },
  deleteText: { fontSize: 14, color: C.textSub, lineHeight: 22, marginBottom: 18 },
  body: { flex: 1 },
  list: { padding: 12, paddingBottom: 20, flexGrow: 1 },
  listWhileSending: { paddingBottom: 64 },
  bubble: { maxWidth: '88%', borderRadius: 14, padding: 12, marginBottom: 10 },
  userBubble: { alignSelf: 'flex-end', backgroundColor: C.primary, borderBottomRightRadius: 4 },
  userText: { color: '#fff', fontSize: 15, lineHeight: 21 },
  // A fixed width, not shrink-to-fit: on some Android phones a shrink-to-fit card gets a height for a wider
  // card than it is drawn, and a list runs out of it at the bottom (as in the student app)
  botBubble: {
    alignSelf: 'flex-start', width: '88%', backgroundColor: C.card, borderBottomLeftRadius: 4,
    borderWidth: 1, borderColor: C.border,
  },
  generalTag: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    backgroundColor: C.orangeLt, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3, marginBottom: 8,
  },
  appTag: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    backgroundColor: C.blueLt, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3, marginBottom: 8,
  },
  appTagText: { fontSize: 11, fontWeight: '600', color: C.blueDk },
  generalText: { fontSize: 11, fontWeight: '600', color: C.orangeDk },
  chips: { marginTop: 10, gap: 6 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: C.blueLt, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6,
  },
  chipNum: { fontSize: 12, fontWeight: '700', color: C.primary },
  chipText: { flex: 1, fontSize: 12, color: C.blueDk },
  thinking: {
    position: 'absolute', bottom: 12, alignSelf: 'center',
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: C.card, borderRadius: 20, borderWidth: 1, borderColor: C.border,
    paddingHorizontal: 16, paddingVertical: 9,
  },
  thinkingText: { fontSize: 14, fontWeight: '600', color: C.text },
  empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: C.text },
  emptyText: { fontSize: 13, color: C.textSub, textAlign: 'center', lineHeight: 19 },
  inputBar: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 10,
    backgroundColor: C.card, borderTopWidth: 1, borderTopColor: C.border,
  },
  input: {
    flex: 1, maxHeight: 120, fontSize: 15, color: C.text, backgroundColor: C.bg,
    borderRadius: 18, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, paddingVertical: 9,
  },
  sendBtn: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: C.primary,
    alignItems: 'center', justifyContent: 'center',
  },
})
