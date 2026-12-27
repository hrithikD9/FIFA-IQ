import { useEffect, useRef } from 'react'
import { markRead } from '../services/communityApi'
import { sawMessage } from '../utils/unread'

const EVERY_MS = 60_000

/**
 * Marks the open room as read up to its `newest` message (an id; 0 for a match room without messages: it counts as opened; null: nothing to mark), on all the user's devices: at once when it opens,
 * then at most once a minute, and when the room is closed or the tab is hidden. What comes while the tab is hidden stays unread.
 */
export function useReadRoom(id, newest) {
    const seen = useRef(-1)
    const sent = useRef({ id: -1, at: -Infinity })
    const timer = useRef(null)
    const send = useRef(null)

    useEffect(() => {
        send.current = () => {
            clearTimeout(timer.current)
            const before = sent.current.id
            if (seen.current <= before) return
            sent.current = { id: seen.current, at: Date.now() }
            markRead(id, seen.current).catch(() => (sent.current.id = before)) // the next one tries again
        }
    }, [id])

    useEffect(() => {
        const look = () => {
            if (document.visibilityState !== 'visible') return send.current()
            seen.current = Math.max(seen.current, newest ?? -1)
            sawMessage(id, newest ?? 0)
            clearTimeout(timer.current)
            if (seen.current > sent.current.id) timer.current = setTimeout(() => send.current(), Math.max(0, sent.current.at + EVERY_MS - Date.now()))
        }
        look()
        document.addEventListener('visibilitychange', look)
        return () => document.removeEventListener('visibilitychange', look)
    }, [id, newest])

    useEffect(() => () => send.current(), [])
}
