import { useEffect, useRef, useState } from 'react'

const REJOIN_MS = 2000 // wait before rejoining after a failure: 2 s, 4 s, 8 s...
const REJOIN_MAX_MS = 5 * 60_000

const leaving = new Map() // topic: a promise that ends when its old channel is gone

/**
 * The private Realtime channel of a chat room; Supabase decides who may listen. Returns 'live' while it is joined,
 * 'connecting' before that, 'off' after a failure, and null without a `topic`. `handlers`:
 *
 *   onJoined()       joined, also again: messages may have been missed until now
 *   onUpdate(event)  { messages, removed, restored, reactions, typing }: see backend/app/services/community_live.py
 *   onMoved()        the room has a new channel or another state
 *   onRetry()        about to join again after a failure: the room may have moved
 *
 * It joins again as useRealtimeChannel does. That one can't serve here: this topic's name is fixed, and supabase-js
 * returns the old channel for it until that is completely gone.
 */
export function useRoomChannel(supabase, topic, handlers) {
    const latest = useRef(handlers)
    useEffect(() => {
        latest.current = handlers
    })
    const [status, setStatus] = useState({ topic: null, state: null })

    useEffect(() => {
        if (!topic) return undefined
        let ended = false
        let channel = null // the current one; a removed channel's late callbacks are ignored
        let joining = false
        let timer = null
        let failures = 0 // in a row
        let notBefore = 0

        const leave = () => {
            const old = channel
            channel = null
            if (old) leaving.set(topic, Promise.resolve(supabase.removeChannel(old)).catch(() => {}))
        }
        const failed = () => {
            leave()
            setStatus({ topic, state: 'off' })
            notBefore = Date.now() + Math.min(REJOIN_MAX_MS, REJOIN_MS * 2 ** failures)
            failures += 1
            rejoin()
        }
        const join = async () => {
            joining = true
            if (failures) latest.current.onRetry()
            await leaving.get(topic)
            await supabase.realtime.setAuth().catch(() => {}) // a private channel is refused without the sign-in
            joining = false
            if (ended) return
            const joined = supabase.channel(topic, { config: { private: true } })
            channel = joined
            joined
                .on('broadcast', { event: 'update' }, ({ payload }) => channel === joined && latest.current.onUpdate(payload))
                .on('broadcast', { event: 'moved' }, () => channel === joined && latest.current.onMoved())
                .subscribe((state) => {
                    if (channel !== joined) return
                    if (state !== 'SUBSCRIBED') return failed()
                    failures = 0
                    setStatus({ topic, state: 'live' })
                    latest.current.onJoined()
                })
        }
        const usable = () => document.visibilityState === 'visible' && navigator.onLine !== false
        const rejoin = () => {
            if (channel || joining || timer || !usable()) return
            timer = setTimeout(() => {
                timer = null
                if (usable()) join()
            }, Math.max(0, notBefore - Date.now()))
        }

        join()
        document.addEventListener('visibilitychange', rejoin)
        window.addEventListener('online', rejoin)
        return () => {
            ended = true
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', rejoin)
            window.removeEventListener('online', rejoin)
            leave()
        }
    }, [supabase, topic])

    if (!topic) return null
    return status.topic === topic ? status.state : 'connecting'
}
