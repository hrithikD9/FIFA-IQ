import { createContext, useContext } from 'react'

/** The app shell's latest poll of the live feed ({ ok, matches }), or null. */
export const LiveFeedContext = createContext(null)

export const useLiveFeed = () => useContext(LiveFeedContext)
