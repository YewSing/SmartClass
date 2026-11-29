// New quiz (Module 6, plan-shino.md S50, FR-601): the lecturer describes the quiz in a prompt, may pick
// materials to draft from, and the AI writes an unapproved draft with the settings read from the prompt.
// "Write the questions myself" starts an empty draft instead (also the way on when the AI is down, NFR-55).
// Data: GET /kb/courses/{id}/materials, POST /lecturer/quizzes/draft, POST /lecturer/quizzes.
import { useEffect, useState } from 'react'
import { View, Text, TextInput, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Topbar from '../components/Topbar'
import { Btn, Card, ixStyles } from '../components/InteractionParts'
import * as api from '../services/api'
import { PROMPT_EXAMPLE, PROMPT_MAX } from '../services/quiz'
import { C } from '../theme'

export default function QuizCompose({ navigation, route }) {
  const { courseId, courseCode } = route.params ?? {}
  const [prompt, setPrompt] = useState('')
  const [materials, setMaterials] = useState(null)
  const [chosen, setChosen] = useState([])
  const [busy, setBusy] = useState(null)        // 'draft' | 'empty'
  const [error, setError] = useState(null)

  useEffect(() => {
    let live = true
    api.getMaterials(courseId)
      .then(list => { if (live) setMaterials(list.filter(m => m.status === 'indexed')) })
      .catch(() => { if (live) setMaterials([]) })
    return () => { live = false }
  }, [courseId])

  const toggle = (id) => setChosen(cur => cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id])

  const draft = async () => {
    const text = prompt.trim()
    if (!text) { setError('Describe the quiz first.'); return }
    setBusy('draft'); setError(null)
    try {
      const quiz = await api.draftQuiz(courseId, text, chosen)
      navigation.replace('QuizEditor', { quizId: quiz.id, drafted: true })
    } catch (e) {
      setError(e.message ?? 'The AI could not draft the quiz')
      setBusy(null)
    }
  }

  const empty = async () => {
    setBusy('empty'); setError(null)
    try {
      const quiz = await api.createQuiz({ course_id: courseId, title: `${courseCode ?? 'New'} quiz`, type: 'graded' })
      navigation.replace('QuizEditor', { quizId: quiz.id })
    } catch (e) {
      setError(e.message ?? 'Could not create the quiz')
      setBusy(null)
    }
  }

  return (
    <View style={styles.flex}>
      <Topbar title="New quiz" sub={courseCode} onBack={() => navigation.goBack()} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.pad} keyboardShouldPersistTaps="handled">
        <Card>
          <Text style={ixStyles.title}>Describe the quiz</Text>
          <Text style={styles.help}>
            Say the type (game or graded), how many multiple-choice and short-answer questions, the topic or week,
            the timer, and when it opens and closes. You can check every setting before publishing.
          </Text>
          <TextInput
            style={[ixStyles.input, styles.prompt]} multiline value={prompt} onChangeText={setPrompt}
            placeholder={PROMPT_EXAMPLE} placeholderTextColor={C.textHint} maxLength={PROMPT_MAX}
            testID="quiz-prompt" editable={!busy} textAlignVertical="top"
          />
          <TouchableOpacity onPress={() => setPrompt(PROMPT_EXAMPLE)} disabled={!!busy} testID="quiz-prompt-example">
            <Text style={styles.link}>Use the example</Text>
          </TouchableOpacity>
        </Card>

        <Card>
          <Text style={ixStyles.title}>Materials (optional)</Text>
          <Text style={styles.help}>Pick files to draft from only those. With none picked, all the course's materials are used.</Text>
          {materials == null ? <ActivityIndicator color={C.primary} style={styles.spin} />
            : materials.length ? (
              <View style={ixStyles.wrap}>
                {materials.map(m => {
                  const on = chosen.includes(m.id)
                  return (
                    <TouchableOpacity key={m.id} onPress={() => toggle(m.id)} disabled={!!busy} testID="quiz-material"
                      style={[styles.chip, on && styles.chipOn]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                      <Ionicons name={on ? 'checkmark-circle' : 'document-outline'} size={14} color={on ? C.primary : C.textSub} />
                      <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>{m.title}</Text>
                    </TouchableOpacity>
                  )
                })}
              </View>
            ) : <Text style={styles.help} testID="quiz-no-materials">No indexed materials in this course yet.</Text>}
        </Card>

        {error ? <Text style={[ixStyles.formError, styles.error]} testID="quiz-compose-error">{error}</Text> : null}
        {busy === 'draft' ? (
          <Text style={styles.help} testID="quiz-drafting">The AI is writing the draft from your materials. This can take a minute.</Text>
        ) : null}
        <View style={styles.actions}>
          <Btn kind="primary" icon="sparkles-outline" label="Draft with AI" onPress={draft} busy={busy === 'draft'}
            disabled={!!busy} testID="quiz-generate" wide />
          <Btn kind="link" label="Write the questions myself" onPress={empty} busy={busy === 'empty'}
            disabled={!!busy} testID="quiz-empty-draft" />
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 16, paddingBottom: 32 },
  help: { fontSize: 13, color: C.textSub, lineHeight: 19, marginTop: 4, marginBottom: 10 },
  prompt: { minHeight: 110 },
  link: { fontSize: 13, fontWeight: '600', color: C.primary, marginTop: 8 },
  spin: { alignSelf: 'flex-start' },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', borderWidth: 1, borderColor: C.border,
    borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: C.card,
  },
  chipOn: { borderColor: C.primary, backgroundColor: C.blueLt },
  chipText: { fontSize: 13, color: C.text, flexShrink: 1 },
  chipTextOn: { color: C.blueDk },
  error: { marginBottom: 10 },
  actions: { gap: 8, alignItems: 'center' },
})
