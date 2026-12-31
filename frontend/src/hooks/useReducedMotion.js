import { useSyncExternalStore } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

const subscribe = (onChange) => {
    const media = window.matchMedia?.(QUERY)
    media?.addEventListener?.('change', onChange)
    return () => media?.removeEventListener?.('change', onChange)
}

/** Whether the reader has asked their device for less movement. */
export const useReducedMotion = () => useSyncExternalStore(subscribe, () => Boolean(window.matchMedia?.(QUERY).matches))
