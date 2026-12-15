import { Platform, useWindowDimensions } from 'react-native'

// Desktop browser layout: side navigation + content filling the rest of the window.
// Phones (and narrow browser windows) keep the bottom tabs unchanged.
export const WIDE_MIN_WIDTH = 900
export const SIDE_NAV_WIDTH = 232

export function useWideLayout() {
  const { width } = useWindowDimensions()
  return Platform.OS === 'web' && width >= WIDE_MIN_WIDTH
}
