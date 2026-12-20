/*
 * Which events this tab has already shown as a toast, so one event is shown once: a live-score
 * toast and the notification row for the same kick-off or result, a row that arrives by
 * Realtime and again in the bell's next poll, or the same toast after a reload (kept in
 * sessionStorage, per tab).
 */

const STORE_KEY = 'fi-toasted'
const LIMIT = 300

let memory = null // the list, also kept here when storage is blocked

const read = () => {
    if (memory) return memory
    try {
        memory = JSON.parse(window.sessionStorage.getItem(STORE_KEY) ?? '[]')
        if (!Array.isArray(memory)) memory = []
    } catch {
        memory = []
    }
    return memory
}

const write = (list) => {
    memory = list.slice(-LIMIT)
    try {
        window.sessionStorage.setItem(STORE_KEY, JSON.stringify(memory))
    } catch {
        // blocked: remembered for this page only
    }
}

/**
 * True (and remembered) if none of `keys` has been shown yet; false if any has.
 * Every key is recorded, so any one of them blocks a later toast.
 */
export const claimToast = (keys) => {
    const list = read()
    if (keys.some((k) => list.includes(k))) return false
    write([...list, ...keys])
    return true
}

/** Tests only: forget everything. */
export const resetToastKeys = () => {
    memory = null
    try {
        window.sessionStorage.removeItem(STORE_KEY)
    } catch {
        // nothing stored
    }
}

/**
 * Keys for a notification row. The bell's list doesn't include the row's dedupe_key, so
 * the kick-off and result rows get theirs back from kind, title and link (the notifier's
 * live:<id> and result:<id>), to match the live-score toasts. Every row also gets row:<id>.
 */
export const rowToastKeys = (n) => {
    const keys = [`row:${n.id}`]
    const matchId = /^\/results\/(\d+)$/.exec(n.link ?? '')?.[1]
    if (matchId && n.kind === 'result') keys.push(`result:${matchId}`)
    if (matchId && n.kind === 'match_reminder' && /^Kick-off:/.test(n.title ?? '')) keys.push(`live:${matchId}`)
    return keys
}
