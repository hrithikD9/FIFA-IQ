import { useEffect, useState } from 'react'
import { fetchLiveMatches } from '../services/footballApi'

export const LIVE_POLL_MS = 60_000 // the backend caches the live feed for 60 s

/**
 * Polls /matches/live every minute while the tab is visible (the shell's Live badge and
 * the live-score toasts share it), and once at once when the tab becomes visible again.
 * Nothing is polled while the tab is hidden.
 *
 * Returns the latest poll, a new object each time: { ok, matches, at }, `at`
 * being when the backend got the list from the provider. `ok` is false when the
 * request failed or the backend served an old copy because the provider failed; `matches`
 * then stays the last list known, for the badge.
 */
export function useLiveMatches() {
    const [poll, setPoll] = useState(null)

    useEffect(() => {
        let controller = null
        let timer = null

        const run = () => {
            controller?.abort()
            const current = new AbortController()
            controller = current
            fetchLiveMatches(current.signal).then(
                (body) => {
                    if (current.signal.aborted) return
                    const list = Array.isArray(body?.matches) ? body.matches : null
                    setPoll((prev) => ({ ok: Boolean(list) && !body?.meta?.stale, matches: list ?? prev?.matches ?? [], at: body?.meta?.fetched_at }))
                },
                () => {
                    if (!current.signal.aborted) setPoll((prev) => ({ ok: false, matches: prev?.matches ?? [] }))
                },
            )
        }
        const start = () => {
            if (timer) return
            run()
            timer = setInterval(run, LIVE_POLL_MS)
        }
        const stop = () => {
            clearInterval(timer)
            timer = null
            controller?.abort()
        }
        const onVisibility = () => (document.visibilityState === 'visible' ? start() : stop())

        onVisibility()
        document.addEventListener('visibilitychange', onVisibility)
        return () => {
            stop()
            document.removeEventListener('visibilitychange', onVisibility)
        }
    }, [])

    return poll
}
