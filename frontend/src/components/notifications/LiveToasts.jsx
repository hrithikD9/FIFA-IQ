import { useContext, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { ToastContext } from '../toast-context'
import { useFollows } from '../../context/useFollows'
import { useNotifications } from '../../context/useNotifications'
import { useWatchedMatches } from '../../context/useWatchedMatches'
import { fetchMatch } from '../../services/footballApi'
import { fetchNotificationPrefs } from '../../services/notificationsApi'
import { diffLive, followedTeams, fullTimeToast, isFollowedMatch } from '../../utils/liveToasts'
import { TOAST_MS } from '../../utils/notifications'
import { claimToast } from '../../utils/toastKeys'

const STILL_PLAYING = new Set(['live', 'halftime'])

/**
 * Turns each poll of the live feed (`poll` from useLiveMatches) into toasts for matches of
 * followed teams: kick-off, goal, and full time once the match itself says "finished".
 * Matches watched with "Notify me" get kick-off and full time (score only), whoever plays,
 * and leave the watch list at full time. The keys are shared, so a match that is both
 * followed and watched is announced once. A failed poll changes nothing. Respects the
 * Pop-up switch, and for followed teams the notification types (kick-off: match
 * reminders; goals and full time: results). Each toast shown plays a chime (soft for a
 * kick-off, bright for goals and full time). Renders nothing.
 */
const LiveToasts = ({ poll }) => {
    const toastApi = useContext(ToastContext)
    const navigate = useNavigate()
    const { follows } = useFollows()
    const { toasts, chime } = useNotifications()
    const { watched, remove } = useWatchedMatches()

    const baseline = useRef(null) // match id -> match, from the last good poll
    const prefs = useRef({}) // notification types; a missing one is on
    const latest = useRef({})
    useEffect(() => {
        const followed = followedTeams(follows)
        latest.current = {
            followed,
            teams: { ...followed, matchIds: new Set(watched.map((e) => e.id)) },
            enabled: toasts?.enabled !== false,
            toastApi,
            navigate,
            remove,
            chime,
        }
    })

    useEffect(() => {
        const controller = new AbortController()
        fetchNotificationPrefs(controller.signal)
            .then((body) => {
                prefs.current = body?.prefs ?? {}
            })
            .catch(() => {}) // all on
        return () => controller.abort()
    }, [])

    useEffect(() => {
        if (!poll?.ok) return // failed, or an old copy: keep the baseline as it is

        const show = (t) => {
            const { enabled, toastApi: api, navigate: go, teams, chime: play } = latest.current
            const watchedMatch = teams.matchIds.has(t.matchId) // asked for: not subject to the notification types
            if (!api || !enabled || document.visibilityState !== 'visible') return
            if (!watchedMatch && prefs.current[t.kind] === false) return
            if (!claimToast([t.key])) return
            api.push({ type: 'info', title: t.title, message: t.message, duration: TOAST_MS, onOpen: () => go(t.link) })
            play(t.key.startsWith('live:') ? 'soft' : 'bright')
        }
        // Back into the baseline, unless a later poll has seen it again meanwhile.
        const keep = (m) => {
            if (baseline.current && !baseline.current.has(m.id)) baseline.current.set(m.id, m)
        }

        const { baseline: next, toasts: found, gone } = diffLive(baseline.current, poll.matches, latest.current.teams)
        baseline.current = next
        // Goals only for followed teams: a watched match gets kick-off and full time.
        found.filter((t) => !t.key.startsWith('goal:') || isFollowedMatch(next.get(t.matchId), latest.current.followed)).forEach(show)
        // Gone from the feed: a result only if the match itself says so.
        gone.forEach((m) =>
            fetchMatch(m.id).then(
                (body) => {
                    const match = body?.match
                    if (!match || body?.meta?.stale) return keep(m)
                    if (match.status === 'finished') {
                        const t = fullTimeToast(match)
                        const watchedMatch = latest.current.teams.matchIds.has(match.id)
                        show(watchedMatch ? { ...t, message: undefined } : t) // watched: the final score only
                        if (watchedMatch) latest.current.remove(match.id)
                        return undefined
                    }
                    if (STILL_PLAYING.has(match.status)) return keep(m) // e.g. extra time, missing from the feed
                    return undefined // postponed or suspended: the notifier tells followers
                },
                () => keep(m),
            ),
        )
    }, [poll])

    return null
}

export default LiveToasts
