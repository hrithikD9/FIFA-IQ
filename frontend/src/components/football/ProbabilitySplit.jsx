import React from 'react'
import { splitPercents } from '../../utils/football'

/**
 * Home / draw / away probabilities as one split bar with labels underneath.
 * Segments are separated by a 2px gap; labels carry the numbers so colour is
 * never the only cue.
 */
const ProbabilitySplit = ({ home, draw, away, homeLabel = 'Home', awayLabel = 'Away', compact = false }) => {
    const total = (Number(home) || 0) + (Number(draw) || 0) + (Number(away) || 0) || 1
    const w = (p) => `${((Number(p) || 0) / total) * 100}%`
    const [h, d, a] = splitPercents(home, draw, away)
    return (
        <div className="flex flex-col gap-1.5">
            <div
                className="flex h-2 gap-0.5 overflow-hidden rounded-full"
                role="img"
                aria-label={`${homeLabel} ${h}%, draw ${d}%, ${awayLabel} ${a}%`}
            >
                <span className="rounded-l-full bg-fi-accent" style={{ width: w(home) }} />
                <span className="bg-fi-muted/50" style={{ width: w(draw) }} />
                <span className="rounded-r-full bg-fi-opp-dark" style={{ width: w(away) }} />
            </div>
            {!compact && (
                <div className="flex justify-between gap-2 text-xs text-fi-muted">
                    <span className="truncate" title={`${h}% ${homeLabel}`}>
                        <span className="font-semibold text-fi-text">{h}%</span> {homeLabel}
                    </span>
                    <span>
                        <span className="font-semibold text-fi-text">{d}%</span> Draw
                    </span>
                    <span className="truncate text-right" title={`${a}% ${awayLabel}`}>
                        <span className="font-semibold text-fi-text">{a}%</span> {awayLabel}
                    </span>
                </div>
            )}
        </div>
    )
}

export default ProbabilitySplit
