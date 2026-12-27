import { useSyncExternalStore } from 'react'

// How many messages in General, the user's club rooms and the match rooms they have opened they haven't read: the number on the floating button. It is kept here because the
// button and the Community page are never there together. `unread_room`: the room, if they are all in one. The server knows it for all devices; this is what it said last.
const ASK_AGAIN_MS = 60_000
const NONE = { unread: 0, unread_room: null }
let now = NONE
let askedAt = -Infinity
const readTo = new Map() // room id: the newest message seen on this page, which the server may not know yet
const listeners = new Set()

const subscribe = (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

/** The server has just said it, or it was worked out from the list of rooms: { unread, unread_room }, see fetchUnread. */
export const setUnread = ({ unread = 0, unread_room = null }) => {
    now = { unread, unread_room }
    askedAt = Date.now()
    listeners.forEach((listener) => listener())
}

export const useUnread = () => useSyncExternalStore(subscribe, () => now)

/**
 * Where unread messages lead to, as { to, state }: to their room if they are all in `room`, else to the list with no room open. The page
 * shows the list too if the room can't be opened any more.
 */
export const wayToUnread = (room) => (room ? { to: `/community/${room}`, state: { opened: true, unread: true } } : { to: '/community', state: { pick: true } })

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

/** The same as the server's answer: for General, the club rooms the user is in, and match rooms (which have none until they were opened). */
export const unreadTotal = (rooms) => {
    const found = rooms.filter((r) => (r.kind !== 'club' || r.joined) && unreadIn(r))
    return { unread: found.reduce((n, r) => n + unreadIn(r), 0), unread_room: found.length === 1 ? found[0].id : null }
}

/** Someone else signed in. */
export const forgetUnread = () => {
    readTo.clear()
    setUnread(NONE)
}

export const shownCount = (n) => (n > 9 ? '9+' : String(n))
export const spokenCount = (n) => `${n > 9 ? 'more than 9' : n} unread ${n === 1 ? 'message' : 'messages'}`
