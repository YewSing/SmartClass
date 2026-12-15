// Keeps Home's live class tasks right without a refresh (FR-213): while Home is on screen it listens to the
// interaction of each running class and calls `refresh` when a poll or quick question starts or closes.
import { useCallback, useRef } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { BASE, getToken, refreshAccessToken } from '../services/client'
import { changesHome, connectInteractionLive } from '../services/interaction'

const SETTLE_MS = 300   // several changes at once are one reload

export function useLiveHome(sessionIds, refresh) {
  const key = [...sessionIds].sort((a, b) => a - b).join(',')
  const reload = useRef(refresh)
  reload.current = refresh

  useFocusEffect(useCallback(() => {
    if (!key) return undefined
    let active = true
    let timer = null
    const soon = () => {
      clearTimeout(timer)
      timer = setTimeout(() => { if (active) reload.current() }, SETTLE_MS)
    }
    const connect = () => key.split(',').map(sessionId => {
      let connectedBefore = false
      return connectInteractionLive({
        baseUrl: BASE, sessionId, getToken, refreshToken: refreshAccessToken,
        onMessage: (m) => {
          if (!active) return
          if (changesHome(m, connectedBefore)) soon()
          if (m.type === 'connected') connectedBefore = true
        },
      })
    })
    let live = connect()
    // A phone drops sockets in the background: coming back reconnects and reads again
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return
      live.forEach(l => l.close())
      live = connect()
      soon()
    })
    return () => {
      active = false
      clearTimeout(timer)
      sub?.remove?.()
      live.forEach(l => l.close())
    }
  }, [key]))
}
