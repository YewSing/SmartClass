// Pieces shared by the AI Assistant chat and the "From your quizzes" screen
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Image, Linking } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { appTag, youtubeSearchUrl } from '../services/assistantView'
import { openAtLabel } from '../services/openSource'
import { C } from '../theme'

export function CitationChips({ citations, onOpen }) {
  if (!citations?.length) return null
  return (
    <View style={styles.chips}>
      {citations.map(c => (
        <TouchableOpacity key={c.n} style={styles.chip} onPress={() => onOpen(c)}>
          <Text style={styles.chipNum}>[{c.n}]</Text>
          <Text style={styles.chipText} numberOfLines={1}>{c.title} · {openAtLabel(c)}</Text>
          <Ionicons name="open-outline" size={13} color={C.primary} />
        </TouchableOpacity>
      ))}
    </View>
  )
}

export function GeneralTag() {
  return (
    <View style={styles.generalTag}>
      <Ionicons name="globe-outline" size={12} color={C.orangeDk} />
      <Text style={styles.generalText}>General knowledge · not from your course materials</Text>
    </View>
  )
}

// "App help" or "From your SmartClass data" on answers about the app itself
export function AppTag({ msg }) {
  const tag = appTag(msg)
  if (!tag) return null
  return (
    <View style={styles.appTag} testID="app-answer-tag">
      <Ionicons name={tag.icon} size={12} color={C.blueDk} />
      <Text style={styles.appTagText}>{tag.label}</Text>
    </View>
  )
}

export function RelatedVideos({ state, onFind }) {
  if (!state) {
    return (
      <TouchableOpacity style={styles.findVideos} onPress={onFind} testID="find-videos">
        <Ionicons name="logo-youtube" size={15} color={C.red} />
        <Text style={styles.findVideosText}>Find related videos</Text>
      </TouchableOpacity>
    )
  }
  if (state.loading) {
    return (
      <View style={styles.findVideos}>
        <ActivityIndicator size="small" color={C.red} />
        <Text style={styles.findVideosText}>Finding videos…</Text>
      </View>
    )
  }
  const { videos = [], keywords = [] } = state.data ?? {}
  return (
    <View style={styles.videos} testID="related-videos">
      {videos.map(v => (
        <TouchableOpacity key={v.video_id} style={styles.video} onPress={() => Linking.openURL(v.url)}>
          {v.thumbnail_url
            ? <Image source={{ uri: v.thumbnail_url }} style={styles.thumb} />
            : <View style={[styles.thumb, styles.thumbEmpty]}><Ionicons name="play" size={16} color={C.red} /></View>}
          <View style={styles.flex}>
            <Text style={styles.videoTitle} numberOfLines={2}>{v.title}</Text>
            {v.channel ? <Text style={styles.videoChannel} numberOfLines={1}>{v.channel}</Text> : null}
          </View>
        </TouchableOpacity>
      ))}
      {keywords.length ? (
        <>
          <Text style={styles.keywordsLabel}>{videos.length ? 'Search YouTube for more:' : 'Search YouTube for:'}</Text>
          <View style={styles.keywords}>
            {keywords.map(k => (
              <TouchableOpacity key={k} style={styles.keyword} onPress={() => Linking.openURL(youtubeSearchUrl(k))}>
                <Text style={styles.keywordText}>{k}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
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
  findVideos: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start',
    marginTop: 10, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16,
    borderWidth: 1, borderColor: C.border,
  },
  findVideosText: { fontSize: 12, fontWeight: '600', color: C.textSub },
  videos: { marginTop: 10, gap: 8 },
  video: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  thumb: { width: 96, height: 54, borderRadius: 6, backgroundColor: C.gray100 },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  videoTitle: { fontSize: 13, fontWeight: '600', color: C.text },
  videoChannel: { fontSize: 11, color: C.textSub, marginTop: 2 },
  keywordsLabel: { fontSize: 12, color: C.textSub },
  keywords: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  keyword: { borderRadius: 12, backgroundColor: C.gray100, paddingHorizontal: 9, paddingVertical: 4 },
  keywordText: { fontSize: 12, color: C.text },
})
