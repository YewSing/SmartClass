import { createRef } from 'react'

export const navigationRef = createRef()

export function navigateTo(name, params) {
  if (navigationRef.current) {
    navigationRef.current.navigate(name, params)
  }
}

// Resolves once the signed-in screens can be opened (right after start-up or sign-in they can't yet);
// false when they don't come up in time
export async function screensReady(timeoutMs = 15000) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    const nav = navigationRef.current
    if (nav?.isReady?.() && nav.getRootState()?.routeNames?.includes('Home')) return true
    await new Promise(r => setTimeout(r, 50))
  }
  return false
}
