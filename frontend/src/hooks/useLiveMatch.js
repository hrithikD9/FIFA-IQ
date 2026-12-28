import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveFeed } from '../context/useLiveFeed'
import { fetchMatch, fetchMatchDetails } from '../services/footballApi'
import { PLAYING, gist, isNewer, lookAt, scorersMissing } from '../utils/liveMatch'
import { useApi } from './useApi'

const STARTED = new Set(['finished', ...PLAYING])
const DETAILS_AGAIN_MS = 200_000 // the backend keeps the scorers and cards of a match that is on for 3 minutes

/** Asking again for what is on the page already (`shown`): a failure changes nothing. */
const again = (request, shown) => (shown ? request.catch(() => shown) : request)

/**
 * One match that updates by itself. It has no timer: every poll of the app shell's live feed is a look at it, so a hidden tab
 * asks nothing. The feed's status and score are shown at once, and the match is loaded again (from the backend's cache) when
 * they changed, when it left the feed, and from its kick-off until the feed has it. An older answer never replaces a newer one.
 *
 * Returns { match, data, error, loading, reload, changed, details }: `match` with the newest status and score, `data` the
 * answer it came with, `changed` once the status or score has changed on this page, and `details` (scorers, cards, line-ups;
 * another provider) as from useApi, null data before kick-off.
 */
export function useLiveMatch(matchId) {
    const poll = useLiveFeed()
    const query = useApi(matchId ? `match:${matchId}` : null, async (signal, shown) => {
        const next = await again(fetchMatch(matchId, signal), shown)
        if (!shown) return next
        return next.meta?.stale ? shown : { ...next, head_to_head: next.head_to_head ?? shown.head_to_head }
    })
    const { data, reload } = query
    const loaded = data?.match

    // The newest look, kept across renders.
    const [held, setHeld] = useState(null)
    const inFeed = poll?.ok && loaded ? poll.matches.find((m) => m.id === loaded.id) : null
    const before = held && held.id === loaded?.id ? held : null
    let look = before
    for (const next of [loaded && lookAt(loaded, data.meta?.fetched_at), inFeed && lookAt(inFeed, poll.at)]) {
        if (next && (!look || isNewer(next, look))) look = next
    }
    if (look !== before) look = { ...look, changed: Boolean(before) && (before.changed || gist(before) !== gist(look)) }
    if (look !== held) setHeld(look)
    const match = useMemo(() => (loaded && look ? { ...loaded, status: look.status, score: look.score } : null), [loaded, look])

    const details = useApi(match && STARTED.has(match.status) ? `match-details:${matchId}` : null, async (signal, shown) => {
        const next = await again(fetchMatchDetails(matchId, signal), shown)
        return shown?.available && !next.available ? shown : next
    })

    const latest = useRef({})
    useEffect(() => {
        latest.current = { data, match, details: details.data, detailsFailed: Boolean(details.error), reload, reloadDetails: details.reload }
    })

    // The scorers and cards again after each change, and twice more if they are behind the score: that provider has a daily limit.
    const asked = useRef(null)
    const now = match && `${match.id}:${gist(match)}`
    useEffect(() => {
        if (!now) return
        const { match: m, details: have, detailsFailed, reloadDetails } = latest.current
        const last = asked.current
        const same = last?.id === m.id
        if (same && (have || detailsFailed)) reloadDetails()
        asked.current = { id: m.id, status: m.status, at: Date.now(), left: 2, ended: same && PLAYING.has(last.status) && m.status === 'finished' }
    }, [now])

    useEffect(() => {
        const { data: have, match: m, details: shown, reload: load, reloadDetails } = latest.current
        if (!poll?.ok || !m) return
        const gone = !poll.matches.some((e) => e.id === m.id)
        const kickedOff = m.status === 'scheduled' && Date.parse(m.utc_date) <= Date.now()
        if (have.meta?.stale || gist(have.match) !== gist(m) || (gone && (PLAYING.has(m.status) || kickedOff))) load()

        const a = asked.current
        if (!shown || !STARTED.has(m.status)) return
        if (shown.reason === 'not_started') return reloadDetails() // the backend's copy of the match is from before the kick-off
        if (!a?.left || Date.now() - a.at < DETAILS_AGAIN_MS) return
        if (a.ended || scorersMissing(shown.events, m.score)) reloadDetails()
        Object.assign(a, { at: Date.now(), left: a.left - 1, ended: false })
    }, [poll])

    return { ...query, match, changed: Boolean(look?.changed), details }
}
