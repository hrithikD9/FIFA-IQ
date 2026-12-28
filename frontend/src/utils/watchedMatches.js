/*
 * "Notify me" matches are in the account (context/WatchedMatchesContext.jsx). They used to be in localStorage, per user id: a list that
 * is still there is added to the account, each match removed here only after that worked.
 */

export const WATCH_LIMIT = 20 // the server refuses more
const KEEP_AFTER_KICKOFF_MS = 7 * 24 * 3_600_000

const storageKey = (userId) => `fi-watched:${userId}`

const write = (userId, list) => {
    try {
        if (list.length) window.localStorage.setItem(storageKey(userId), JSON.stringify(list))
        else window.localStorage.removeItem(storageKey(userId))
    } catch {
        // storage blocked: there is nothing in it either
    }
}

/** The matches that are still only in this browser: [{ id }]. Those with a kick-off more than 7 days ago are dropped. */
export const readStored = (userId, now = Date.now()) => {
    try {
        const list = JSON.parse(window.localStorage.getItem(storageKey(userId)) ?? '[]')
        return Array.isArray(list) ? list.filter((e) => Number.isInteger(e?.id) && Date.parse(e.kickoff) + KEEP_AFTER_KICKOFF_MS > now).map((e) => ({ id: e.id })) : []
    } catch {
        return []
    }
}

/** Take one out: it is in the account now, or was turned off. Returns those that are left. */
export const dropStored = (userId, id) => {
    try {
        const list = JSON.parse(window.localStorage.getItem(storageKey(userId)) ?? '[]')
        if (Array.isArray(list)) write(userId, list.filter((e) => e?.id !== id))
    } catch {
        // see write
    }
    return readStored(userId)
}
