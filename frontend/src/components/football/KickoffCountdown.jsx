import React, { useRef } from 'react'
import { Pill } from './ui'
import { useLiveFeed } from '../../context/useLiveFeed'
import { lastNow, useNow } from '../../hooks/useNow'
import { useOnScreen } from '../../hooks/useOnScreen'
import { HOUR_MS, countdownState, spokenCountdown } from '../../utils/countdown'
import { STATUS_LABELS, STATUS_TONES, formatKickoff, formatMatchDate } from '../../utils/football'

/**
 * Time to kick-off ("3d 4h", "5h 12m", "mm:ss"), then the Live badge once the live feed
 * has the match ("Starting soon" until it does). Postponed, suspended or cancelled matches
 * show their status instead. Uses the page's shared clock, which ticks every second only
 * while a countdown under 1 h is on screen.
 */
const KickoffCountdown = ({ match, className = '' }) => {
    const ref = useRef(null)
    const onScreen = useOnScreen(ref)
    const feed = useLiveFeed()
    const kickoff = Date.parse(match.utc_date)
    const left = kickoff - lastNow()
    const now = useNow(onScreen && left > 0 && left < HOUR_MS)
    const inFeed = Boolean(feed?.matches?.some((m) => m.id === match.id))
    const state = countdownState(match, now, inFeed)

    let content = null
    if (state.kind === 'countdown') {
        content = (
            <time
                dateTime={match.utc_date}
                title={`Kick-off ${formatMatchDate(match.utc_date)}, ${formatKickoff(match.utc_date)} (your time)`}
                className={`tabular-nums font-semibold ${state.urgent ? 'text-fi-accent-light' : 'text-fi-muted'}`}
            >
                <span aria-hidden="true">{state.text}</span>
                <span className="sr-only">Kick-off in {spokenCountdown(state.ms)}</span>
            </time>
        )
    } else if (state.kind === 'soon') {
        content = <span className="font-semibold text-fi-accent-light">Starting soon</span>
    } else if (state.kind === 'live') {
        content = (
            <Pill tone={STATUS_TONES.live} dot>
                {STATUS_LABELS.live}
            </Pill>
        )
    } else if (state.kind === 'status') {
        content = <Pill tone={STATUS_TONES[state.status]}>{STATUS_LABELS[state.status]}</Pill>
    }

    return (
        <span ref={ref} className={`inline-flex items-center ${className}`}>
            {content}
        </span>
    )
}

export default KickoffCountdown
