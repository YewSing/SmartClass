// The one way both apps write a course: its code in blue, then its name in black, on one line.
// A long name wraps under the code. The same file is in both apps.
import { Text } from 'react-native'
import { C } from '../theme'

export default function CourseTitle({ code, name, size = 15, style, testID, nameTestID, numberOfLines }) {
  return (
    <Text style={[{ fontSize: size, lineHeight: Math.round(size * 1.35), fontWeight: '700', color: C.text }, style]}
      testID={testID} numberOfLines={numberOfLines}>
      <Text style={{ color: C.primary }}>{code}</Text>
      {name ? ' ' : null}
      {name ? <Text testID={nameTestID}>{name}</Text> : null}
    </Text>
  )
}
