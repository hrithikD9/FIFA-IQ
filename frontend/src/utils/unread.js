import { useSyncExternalStore } from 'react'

// How many messages in General and the user's club rooms they haven't read: the number on the floating button. It is kept here because the
// button and the Community page are never there together. The server knows it for all devices; this is what it said last.
const ASK_AGAIN_MS = 60_000
let count = 0
let askedAt = -Infinity
const readTo = new Map() // room id: the newest message seen on this page, which the server may not know yet
const listeners = new Set()

const subscribe = (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

/** The server has just said it, or it was worked out from the list of rooms. */
export const setUnread = (n) => {
    count = n
    askedAt = Date.now()
    listeners.forEach((listener) => listener())
}

export const useUnread = () => useSyncExternalStore(subscribe, () => count)

/** Whether the last answer is a minute old. If so, the next minute begins: ask now. */
export const mayAskAgain = () => {
    if (Date.now() - askedAt < ASK_AGAIN_MS) return false
    askedAt = Date.now()
    return true
}

export const sawMessage = (roomId, messageId) => {
    if (messageId > (readTo.get(roomId) ?? 0)) readTo.set(roomId, messageId)
}

/** The unread messages in a room of the list: none if its newest message was seen here since the list was made. */
export const unreadIn = (room) => (room.unread && room.last_message_id > (readTo.get(room.id) ?? 0) ? room.unread : 0)

/** The same number as the server's: General and the club rooms the user is in. */
export const unreadTotal = (rooms) => rooms.reduce((n, r) => (r.kind === 'general' || r.joined ? n + unreadIn(r) : n), 0)

/** Someone else signed in. */
export const forgetUnread = () => {
    readTo.clear()
    setUnread(0)
}

export const shownCount = (n) => (n > 9 ? '9+' : String(n))
export const spokenCount = (n) => `${n > 9 ? 'more than 9' : n} unread ${n === 1 ? 'message' : 'messages'}`
