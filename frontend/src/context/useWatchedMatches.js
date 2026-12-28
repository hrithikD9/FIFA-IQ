import { createContext, useContext } from 'react'

export const WatchedMatchesContextObject = createContext(null)

// Signed out (public pages) or in isolated tests: no "Notify me".
const UNAVAILABLE = {
    available: false,
    ready: false,
    watched: [],
    isWatched: () => false,
    toggle: () => {},
    remove: () => {},
}

export const useWatchedMatches = () => useContext(WatchedMatchesContextObject) ?? UNAVAILABLE
