import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ToastContext } from '../components/toast-context'
import { addWatched, plannedAlerts, pruneWatched, readWatched, removeWatched, saveWatched, syncWatched, WATCH_LIMIT } from '../utils/watchedMatches'
import { useNotifications } from './useNotifications'
import { WatchedMatchesContextObject } from './useWatchedMatches'

const MAX_TIMEOUT_MS = 2_147_483_647 // setTimeout's limit (~24.8 days); later alerts are planned on a later visit

/**
 * The signed-in user's "Notify me" matches, and the timers for their 1-hour and 15-minute
 * alerts. Mount it with key={userId}: another user gets their own list.
 */
export const WatchedMatchesProvider = ({ userId, children }) => {
    const { alert } = useNotifications()
    const toastApi = useContext(ToastContext)
    const [watched, setWatched] = useState(() => pruneWatched(readWatched(userId), Date.now()))

    useEffect(() => {
        saveWatched(userId, watched)
    }, [userId, watched])

    // Planned again whenever the list changes (added, removed, kick-off moved).
    useEffect(() => {
        const now = Date.now()
        const timers = plannedAlerts(watched, now)
            .filter((a) => a.at - now <= MAX_TIMEOUT_MS)
            .map((a) =>
                setTimeout(() => {
                    if (Date.now() >= a.kickoff) return // woke up too late (e.g. a sleeping laptop): skip
                    alert({ keys: [a.key], title: a.title, message: a.message, link: a.link })
                }, a.at - now),
            )
        return () => timers.forEach(clearTimeout)
    }, [watched, alert])

    const toggle = useCallback(
        (match) => {
            if (watched.some((e) => e.id === match.id)) {
                setWatched((list) => removeWatched(list, match.id))
                return { added: false, full: false }
            }
            const result = addWatched(watched, match)
            if (result.full) {
                toastApi?.push({
                    type: 'error',
                    title: `You can get alerts for up to ${WATCH_LIMIT} matches`,
                    message: 'Turn one off first.',
                })
            } else {
                setWatched((list) => addWatched(list, match).list)
            }
            return result
        },
        [watched, toastApi],
    )

    const sync = useCallback((match) => setWatched((list) => syncWatched(list, match)), [])
    const remove = useCallback((id) => setWatched((list) => removeWatched(list, id)), [])

    const value = useMemo(
        () => ({
            available: true,
            watched,
            isWatched: (id) => watched.some((e) => e.id === id),
            toggle,
            sync,
            remove,
        }),
        [watched, toggle, sync, remove],
    )
    return <WatchedMatchesContextObject.Provider value={value}>{children}</WatchedMatchesContextObject.Provider>
}
