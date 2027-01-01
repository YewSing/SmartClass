import { useEffect } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useStudent } from '../context/StudentContext'
import Badge from '../components/Badge'
import CourseTitle from '../components/CourseTitle'
import { courseCards } from '../services/dashboard'
import { C } from '../theme'

const ACCOUNT_FIELDS = (s) => [
  { icon: 'card-outline',     bg: C.blueLt,   color: C.primary,   label: 'Matric Number',   value: s?.matricNo },
  { icon: 'mail-outline',     bg: C.blueLt,   color: C.primary,   label: 'Email',           value: s?.email },
  { icon: 'school-outline',   bg: C.greenLt,  color: C.green,     label: 'Programme',       value: s?.programme },
  { icon: 'business-outline', bg: C.yellowLt, color: C.yellowDk,  label: 'Faculty',         value: s?.faculty },
  { icon: 'layers-outline',   bg: C.orangeLt, color: C.orange,    label: 'Year / Semester', value: s?.yearSem },
]

export default function Profile({ navigation }) {
  const { state, loadClasses, openModal } = useStudent()
  const { student, classes } = state
  const insets = useSafeAreaInsets()

  useEffect(() => { loadClasses() }, [loadClasses])

  const initials = student?.initials ?? '??'

  const confirmSignOut = () => openModal('signout')

  return (
    <View style={styles.flex}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <Text style={styles.headerTitle}>My Profile</Text>
      </View>

      <ScrollView style={styles.flex} showsVerticalScrollIndicator={false}>
        {/* Hero */}
        <View style={styles.hero}>
          <View style={styles.heroAvatar}>
            <Text style={styles.heroInitials}>{initials}</Text>
          </View>
          <Text style={styles.heroName}>{student?.name ?? '—'}</Text>
          <Text style={styles.heroEmail}>{student?.email ?? '—'}</Text>
          <View style={styles.heroRoleBadge}>
            <Text style={styles.heroRoleText}>Student</Text>
          </View>
        </View>

        {/* Account details */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Account Details</Text>
          {ACCOUNT_FIELDS(student).map(f => (
            <View key={f.label} style={styles.profileField}>
              <View style={[styles.fieldIcon, { backgroundColor: f.bg }]}>
                <Ionicons name={f.icon} size={16} color={f.color} />
              </View>
              <View style={styles.fieldContent}>
                <Text style={styles.fieldLabel}>{f.label}</Text>
                <Text style={styles.fieldValue}>{f.value || '—'}</Text>
              </View>
            </View>
          ))}
        </View>

        {/* Enrolled classes */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Enrolled Classes</Text>
          {classes.length === 0 ? (
            <View style={styles.profileField}>
              <Text style={styles.noClassText}>No enrolled classes</Text>
            </View>
          ) : courseCards(classes).map(course => (
            <View key={course.courseId ?? course.code} style={styles.classCard}>
              <CourseTitle code={course.code} name={course.name} />
              {course.slots.map(slot => (
                <View key={slot.id} style={styles.classRow}>
                  <View style={styles.classMeta}>
                    <View style={styles.metaItem}>
                      <Ionicons name="time-outline" size={14} color={C.textSub} />
                      <Text style={styles.metaText}>{slot.when}</Text>
                    </View>
                    {slot.venue ? (
                      <View style={styles.metaItem}>
                        <Ionicons name="location-outline" size={14} color={C.textSub} />
                        <Text style={styles.metaText}>{slot.venue}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Badge variant={slot.type === 'LECTURE' ? 'blue' : 'green'} style={styles.classBadge} textStyle={styles.classBadgeText}>
                    {slot.typeLabel}
                  </Badge>
                </View>
              ))}
            </View>
          ))}
        </View>

        {/* Account actions */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Account</Text>
          <TouchableOpacity style={styles.actionRow} onPress={() => navigation.navigate('FaceEnrolment')}>
            <View style={[styles.fieldIcon, { backgroundColor: C.blueLt }]}>
              <Ionicons name="scan-outline" size={16} color={C.primary} />
            </View>
            <Text style={styles.actionLabel}>Face enrolment</Text>
            <Ionicons name="chevron-forward" size={16} color={C.textHint} />
          </TouchableOpacity>
          <TouchableOpacity style={[styles.actionRow, { borderBottomWidth: 0 }]} onPress={confirmSignOut}>
            <View style={[styles.fieldIcon, { backgroundColor: C.redLt }]}>
              <Ionicons name="log-out-outline" size={16} color={C.red} />
            </View>
            <Text style={[styles.actionLabel, { color: C.red }]}>Sign Out</Text>
            <Ionicons name="chevron-forward" size={16} color={C.red} />
          </TouchableOpacity>
        </View>

        <Text style={styles.footer}>SmartClass Student App · v1.0.0 · University of Malaya</Text>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: C.bg },
  header: {
    backgroundColor: C.card,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: C.text,
  },
  hero: {
    alignItems: 'center',
    paddingVertical: 28,
    backgroundColor: C.card,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    marginBottom: 12,
  },
  heroAvatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  heroInitials: {
    fontSize: 26,
    fontWeight: '800',
    color: '#fff',
  },
  heroName: {
    fontSize: 20,
    fontWeight: '700',
    color: C.text,
    marginBottom: 2,
  },
  heroEmail: {
    fontSize: 13,
    color: C.textSub,
    marginBottom: 10,
  },
  heroRoleBadge: {
    backgroundColor: C.blueLt,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
  },
  heroRoleText: {
    fontSize: 11,
    fontWeight: '700',
    color: C.primary,
  },
  section: {
    backgroundColor: C.card,
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: C.border,
  },
  sectionLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: C.textSub,
    marginBottom: 10,
  },
  profileField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  fieldIcon: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  fieldContent: {
    flex: 1,
  },
  fieldLabel: {
    fontSize: 11,
    color: C.textSub,
    marginBottom: 1,
  },
  fieldValue: {
    fontSize: 14,
    fontWeight: '600',
    color: C.text,
  },
  noClassText: {
    fontSize: 13,
    color: C.textHint,
  },
  classCard: {
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    gap: 8,
  },
  classRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  classMeta: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  metaText: { fontSize: 12, color: C.textSub, flexShrink: 1 },
  classBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  classBadgeText: {
    fontWeight: '500',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  actionLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: C.text,
  },
  footer: {
    textAlign: 'center',
    padding: 16,
    paddingBottom: 32,
    fontSize: 11,
    color: C.textHint,
  },
})
