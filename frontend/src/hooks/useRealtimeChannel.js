import { useEffect, useRef } from 'react'

const REJOIN_MS = 2000 // wait before rejoining after a failure: 2 s, 4 s, 8 s...
const REJOIN_MAX_MS = 5 * 60_000

let channelCount = 0 // a fresh topic per subscription, so a channel being removed is never reused

/**
 * One Supabase Realtime channel for changes to a public table: `onChange` gets each payload.
 * No channel without a `topic` or without Realtime in the client. Removed when the topic
 * changes and on unmount.
 *
 * If it fails or closes, it is joined again when the tab is visible and the browser online: at
 * once if they already are (a dead connection is often noticed only after the tab is back),
 * else when that happens. Each failure in a row waits longer.
 */
export function useRealtimeChannel(supabase, topic, { event, table, filter }, onChange) {
    const latest = useRef(null)
    useEffect(() => {
        latest.current = onChange
    }, [onChange])

    useEffect(() => {
        if (!topic || typeof supabase?.channel !== 'function') return undefined
        let channel = null // the current one; a removed channel's late callbacks are ignored
        let timer = null
        let failures = 0 // in a row
        let notBefore = 0

        const leave = () => {
            const old = channel
            channel = null
            if (old) supabase.removeChannel(old)
        }
        const join = () => {
            channelCount += 1
            const joined = supabase.channel(`${topic}:${channelCount}`)
            channel = joined
            joined
                .on('postgres_changes', { event, schema: 'public', table, filter }, (payload) => latest.current?.(payload))
                .subscribe((state) => {
                    if (channel !== joined) return
                    if (state === 'SUBSCRIBED') failures = 0
                    if (!['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(state)) return
                    leave()
                    notBefore = Date.now() + Math.min(REJOIN_MAX_MS, REJOIN_MS * 2 ** failures)
                    failures += 1
                    rejoin()
                })
        }
        const usable = () => document.visibilityState === 'visible' && navigator.onLine !== false
        const rejoin = () => {
            if (channel || timer || !usable()) return
            timer = setTimeout(() => {
                timer = null
                if (usable()) join()
            }, Math.max(0, notBefore - Date.now()))
        }

        join()
        document.addEventListener('visibilitychange', rejoin)
        window.addEventListener('online', rejoin)
        return () => {
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', rejoin)
            window.removeEventListener('online', rejoin)
            leave()
        }
    }, [supabase, topic, event, table, filter])
}
