import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchRooms } from '../services/communityApi'

const EVERY_MS = 60_000

/**
 * The rooms on the Community page, asked for once a minute while the tab is visible, and at once when it is visible again after
 * longer. Returns { rooms, requests, leftOut, checks, error, unavailable, refresh }: `rooms` is null until the first answer and stays after an error,
 * `requests` are the user's own open ones, `leftOut` the emoji that can't be a reaction,
 * `checks` counts the answers. `unavailable`: this person may not see Community (any more). `refresh` asks now and returns an
 * error, or null.
 */
export function useRooms() {
    const [state, setState] = useState({ rooms: null, requests: [], leftOut: undefined, checks: 0, error: null, unavailable: false })
    const asked = useRef(0)
    const stopped = useRef(false)

    const refresh = useCallback(async () => {
        asked.current += 1
        const mine = asked.current
        try {
            const { rooms, requests = [], left_out: leftOut } = await fetchRooms() // no requests: an older backend
            if (mine === asked.current) setState((s) => ({ rooms, requests, leftOut, checks: s.checks + 1, error: null, unavailable: false }))
            return null
        } catch (error) {
            if (mine === asked.current) {
                stopped.current = error?.status === 404
                setState((s) => (stopped.current ? { ...s, unavailable: true } : { ...s, error }))
            }
            return error
        }
    }, [])

    useEffect(() => {
        let ended = false
        let timer = null
        let last = -Infinity
        const plan = () => {
            clearTimeout(timer)
            if (ended || stopped.current || document.visibilityState !== 'visible') return
            timer = setTimeout(async () => {
                if (stopped.current) return
                last = Date.now()
                await refresh()
                plan()
            }, Math.max(0, last + EVERY_MS - Date.now()))
        }
        plan()
        document.addEventListener('visibilitychange', plan)
        return () => {
            ended = true
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', plan)
        }
    }, [refresh])

    return { ...state, refresh }
}
