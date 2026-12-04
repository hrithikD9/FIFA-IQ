import { createContext, useContext } from 'react'

export const FollowsContextObject = createContext(null)

// Outside the app shell (public pages, isolated tests) following is simply unavailable.
const UNAVAILABLE = {
    status: 'unavailable',
    follows: [],
    isFollowing: () => false,
    isPending: () => false,
    toggle: async () => {},
    ensure: async () => {},
    reload: () => {},
}

export const followKey = (type, id) => `${type}:${Number(id)}`

export const useFollows = () => useContext(FollowsContextObject) ?? UNAVAILABLE
