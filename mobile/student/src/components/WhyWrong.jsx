// "Why was I wrong?" under a released wrong quiz answer (FR-823): a small link, then the explanation with its
// sources. On "From your quizzes" (Module 8) and the quiz result (Module 6). `showAnswers` adds the student's
// and the correct answer, for a screen that doesn't show them already; `label` is a note on the link's line.
import { useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import MarkdownText from './MarkdownText'
import { CitationChips, GeneralTag } from './AssistantParts'
import { useStudent } from '../context/StudentContext'
import { explainQuizAnswer } from '../services/api'
import { C } from '../theme'

export default function WhyWrong({ courseId, quizId, questionId, onOpen, showAnswers = false, label = null }) {
  const { showToast } = useStudent()
  const [loading, setLoading] = useState(false)
  const [help, setHelp] = useState(null)

  const explain = async () => {
    setLoading(true)
    try {
      setHelp(await explainQuizAnswer(courseId, quizId, questionId))
    } catch (e) { showToast(e.message, 'error') } finally { setLoading(false) }
  }

  if (!help) {
    return (
      <View style={styles.row}>
        {label ? <Text style={styles.label}>{label}</Text> : null}
        <TouchableOpacity style={[styles.whyLink, label && styles.whyLinkInline]} onPress={explain} disabled={loading}
          accessibilityRole="button" testID="quiz-help-why">
          {loading ? <ActivityIndicator size="small" color={C.primary} /> : null}
          <Text style={styles.whyText}>{loading ? 'Working on it…' : 'Why was I wrong?'}</Text>
        </TouchableOpacity>
      </View>
    )
  }
  const explanation = (
    <View style={styles.help} testID="quiz-help-explanation">
      <View style={styles.helpHead}>
        <Ionicons name="sparkles-outline" size={15} color={C.primary} />
        <Text style={styles.helpTitle}>Why was I wrong?</Text>
      </View>
      {showAnswers ? (
        <Text style={styles.answer}><Text style={styles.answerLabel}>Your answer: </Text>{help.your_answer || 'No answer'}</Text>
      ) : null}
      {showAnswers && help.correct_answer ? (
        <Text style={styles.answer}><Text style={styles.answerLabel}>Correct answer: </Text>{help.correct_answer}</Text>
      ) : null}
      {help.source_type === 'general' ? <GeneralTag /> : null}
      <MarkdownText>{help.content}</MarkdownText>
      <CitationChips citations={help.citations} onOpen={onOpen} />
    </View>
  )
  return label ? <View><Text style={styles.label}>{label}</Text>{explanation}</View> : explanation
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  label: { flex: 1, fontSize: 12, color: C.textSub },
  // 48 high to tap (NFR-44); beside a label it reaches over the plain text around it, so the line stays short
  whyLink: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48 },
  whyLinkInline: { marginVertical: -12 },
  whyText: { fontSize: 13, fontWeight: '600', color: C.primary },
  help: { marginTop: 8, padding: 12, gap: 8, borderRadius: 10, borderWidth: 1, borderColor: C.primary },
  helpHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  helpTitle: { fontSize: 14, fontWeight: '700', color: C.primary },
  answer: { fontSize: 13, color: C.text, lineHeight: 19 },
  answerLabel: { fontWeight: '600', color: C.textSub },
})
