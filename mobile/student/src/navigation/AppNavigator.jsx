import { NavigationContainer } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { View, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useStudent } from '../context/StudentContext'
import { navigationRef } from './navigationRef'
import ToastContainer from '../components/Toast'
import ModalRouter from '../components/Modals'
import RecordedBanner from '../components/RecordedBanner'
import { C } from '../theme'

// ─── Screens ──────────────────────────────────────────────────────────────────
import Login from '../screens/Login'
import Home from '../screens/Home'
import Notifications from '../screens/Notifications'
import CoursePage from '../screens/CoursePage'
import MoodlePage from '../screens/MoodlePage'
import NotificationPrefs from '../screens/NotificationPrefs'
import LiveClass from '../screens/LiveClass'
import Quizzes from '../screens/Quizzes'
import QuizAttempt from '../screens/QuizAttempt'
import QuizResult from '../screens/QuizResult'
import QuizGame from '../screens/QuizGame'
import CourseQuizzes from '../screens/CourseQuizzes'
import Attendance from '../screens/Attendance'
import AttSessionDetail from '../screens/AttSessionDetail'
import Profile from '../screens/Profile'
import Insights from '../screens/Insights'
import Assistant from '../screens/Assistant'
import AssistantPdf from '../screens/AssistantPdf'
import QuizHelp from '../screens/QuizHelp'
import Flashcards from '../screens/Flashcards'
import Practice from '../screens/Practice'
import FaceEnrolment from '../screens/FaceEnrolment'
import FaceConsent from '../screens/FaceConsent'
import FaceCapture from '../screens/FaceCapture'

const Stack = createNativeStackNavigator()
const Tab   = createBottomTabNavigator()

// ─── Stacks ───────────────────────────────────────────────────────────────────

function HomeStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="HomeScreen" component={Home} />
      <Stack.Screen name="Notifications" component={Notifications} />
      <Stack.Screen name="CoursePage" component={CoursePage} />
      <Stack.Screen name="MoodlePage" component={MoodlePage} />
      <Stack.Screen name="NotificationPrefs" component={NotificationPrefs} />
      <Stack.Screen name="LiveClass" component={LiveClass} />
      <Stack.Screen name="AssistantPdf" component={AssistantPdf} />
    </Stack.Navigator>
  )
}

// One page per quiz, so opening another quiz from Home never reuses the page of the one left open
const quizId = ({ params }) => String(params?.quizId)

// The Quiz tab (Module 6): every quiz of the student's courses, and taking one. Home's quiz cards and
// notification links open here too.
function QuizStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="QuizzesScreen" component={Quizzes} />
      <Stack.Screen name="CourseQuizzes" component={CourseQuizzes} />
      <Stack.Screen name="QuizAttempt" component={QuizAttempt} getId={quizId} options={{ gestureEnabled: false }} />
      <Stack.Screen name="QuizResult" component={QuizResult} getId={quizId} />
      <Stack.Screen name="AssistantPdf" component={AssistantPdf} />
      <Stack.Screen name="QuizGame" component={QuizGame} getId={quizId} />
    </Stack.Navigator>
  )
}

function AttendanceStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="AttendanceScreen"  component={Attendance} />
      <Stack.Screen name="AttSessionDetail"  component={AttSessionDetail} />
    </Stack.Navigator>
  )
}

// The student's own learning insights per course (Module 7)
function InsightsStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="InsightsScreen" component={Insights} />
    </Stack.Navigator>
  )
}

function AssistantStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="AssistantScreen" component={Assistant} />
      <Stack.Screen name="AssistantPdf"    component={AssistantPdf} />
      <Stack.Screen name="QuizHelp"        component={QuizHelp} />
      <Stack.Screen name="Flashcards"      component={Flashcards} />
      <Stack.Screen name="Practice"        component={Practice} />
    </Stack.Navigator>
  )
}

function ProfileStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="ProfileScreen" component={Profile} />
      <Stack.Screen name="FaceEnrolment" component={FaceEnrolment} />
      <Stack.Screen name="FaceConsent"   component={FaceConsent} />
      <Stack.Screen name="FaceCapture"   component={FaceCapture} />
    </Stack.Navigator>
  )
}

// ─── Main tabs ────────────────────────────────────────────────────────────────

const TAB_ICONS = {
  Home:          { active: 'home',                inactive: 'home-outline' },
  Attendance:    { active: 'calendar',            inactive: 'calendar-outline' },
  Quiz:          { active: 'help-circle',         inactive: 'help-circle-outline' },
  Assistant:     { active: 'sparkles',            inactive: 'sparkles-outline' },
  Insights:      { active: 'stats-chart',         inactive: 'stats-chart-outline' },
  Profile:       { active: 'person',              inactive: 'person-outline' },
}

// Each tab's main page. Pressing a tab goes here, rather than back to the page last left open in it.
const TAB_ROOTS = {
  Home:       'HomeScreen',
  Attendance: 'AttendanceScreen',
  Quiz:       'QuizzesScreen',
  Assistant:  'AssistantScreen',
  Insights:   'InsightsScreen',
  Profile:    'ProfileScreen',
}

function MainTabs() {
  const { bottom } = useSafeAreaInsets()
  return (
    <Tab.Navigator
      screenListeners={({ navigation, route }) => ({
        tabPress: (e) => {
          e.preventDefault()
          navigation.navigate(route.name, { screen: TAB_ROOTS[route.name] })
        },
      })}
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: C.primary,
        tabBarInactiveTintColor: C.textHint,
        tabBarStyle: {
          backgroundColor: C.card,
          borderTopWidth: 1,
          borderTopColor: C.border,
          paddingBottom: 4 + bottom,
          height: 60 + bottom,
        },
        tabBarLabelStyle: {
          fontSize: 10,
          fontWeight: '600',
        },
        tabBarIcon: ({ focused, color, size }) => {
          const icons = TAB_ICONS[route.name]
          const iconName = focused ? icons.active : icons.inactive
          return <Ionicons name={iconName} size={size} color={color} />
        },
      })}
    >
      <Tab.Screen name="Home"          component={HomeStack}          options={{ title: 'Home' }} />
      <Tab.Screen name="Attendance"    component={AttendanceStack}    options={{ title: 'Attendance', tabBarTestID: 'tab-attendance' }} />
      <Tab.Screen name="Quiz"          component={QuizStack}          options={{ title: 'Quiz', tabBarTestID: 'tab-quiz' }} />
      <Tab.Screen name="Assistant"     component={AssistantStack}     options={{ title: 'Assistant', tabBarTestID: 'tab-assistant' }} />
      <Tab.Screen name="Insights"      component={InsightsStack}      options={{ title: 'Insights', tabBarTestID: 'tab-insights' }} />
      <Tab.Screen name="Profile"       component={ProfileStack}       options={{ title: 'Profile' }} />
    </Tab.Navigator>
  )
}

// ─── Login stack ──────────────────────────────────────────────────────────────

function LoginStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Login" component={Login} />
    </Stack.Navigator>
  )
}

// ─── Root navigator ───────────────────────────────────────────────────────────

export default function AppNavigator() {
  const { state } = useStudent()

  if (state.restoring) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg }}>
        <ActivityIndicator size="large" color={C.primary} accessibilityLabel="Signing you in" />
      </View>
    )
  }

  return (
    <NavigationContainer ref={navigationRef}>
      {state.isLoggedIn ? <MainTabs /> : <LoginStack />}
      {state.isLoggedIn ? <RecordedBanner /> : null}
      <ToastContainer />
      <ModalRouter />
    </NavigationContainer>
  )
}
