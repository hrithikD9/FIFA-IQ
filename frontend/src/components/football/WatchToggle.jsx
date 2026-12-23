import React, { useEffect } from 'react'
import { Bell, BellRing } from 'lucide-react'
import { useWatchedMatches } from '../../context/useWatchedMatches'

/**
 * "Notify me about this match": alerts 1 hour and 15 minutes before kick-off, at kick-off and
 * at full time. Shown for upcoming matches (and while a watched one is playing, to turn it
 * off). It also keeps the stored match up to date: a new kick-off time moves the alerts, and
 * full time removes it.
 */
const WatchToggle = ({ match, className = '' }) => {
    const { available, isWatched, toggle, sync } = useWatchedMatches()
    const on = isWatched(match.id)

    useEffect(() => {
        if (on) sync(match)
    }, [on, sync, match])

    const playing = match.status === 'live' || match.status === 'halftime'
    if (!available || !(match.status === 'scheduled' || (on && playing))) return null

    const Icon = on ? BellRing : Bell
    return (
        <button
            type="button"
            aria-pressed={on}
            data-tour="notify"
            aria-label="Notify me about this match"
            title={on ? 'Alerts on for this match' : 'Notify me about this match'}
            onClick={() => toggle(match)}
            className={`grid size-10 shrink-0 place-items-center rounded-xl border transition-colors ${
                on
                    ? 'border-fi-accent/50 bg-fi-accent/15 text-fi-accent-light'
                    : 'border-fi-border bg-fi-surface text-fi-muted hover:border-fi-accent/50 hover:text-fi-strong'
            } ${className}`}
        >
            <Icon className="size-[18px]" aria-hidden="true" />
        </button>
    )
}

export default WatchToggle
