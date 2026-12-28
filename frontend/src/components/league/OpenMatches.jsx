import React, { useState } from 'react'
import { Check } from 'lucide-react'
import { formatKickoff, formatMatchDate, relativeDayLabel, teamCode, toIsoDate } from '../../utils/football'
import { Card, CrestBadge } from '../football/ui'
import { daysUntil, pickLabel, scoreText, teamName } from './labels'

const FIRST = 5

/** "Tomorrow", "Thursday"; the date from a week on, when the weekday would be taken for today. */
const dayLabel = (utc) => (daysUntil(utc) > 6 ? formatMatchDate(utc) : relativeDayLabel(new Date(utc)))

const byDay = (fixtures) => {
    const days = new Map()
    fixtures.forEach((f) => {
        const day = toIsoDate(new Date(f.match.utc_date))
        days.set(day, [...(days.get(day) ?? []), f])
    })
    return [...days]
}

const Team = ({ team }) => (
    <span className="flex min-w-0 items-center gap-2">
        <CrestBadge team={team} size="xs" />
        <span className="min-w-0 wrap-anywhere">{teamName(team)}</span>
    </span>
)

/** What was picked, short: the score, the winner's code or "Draw". */
const Picked = ({ you, match }) => (
    <span className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-fi-inset px-2.5 text-xs font-semibold text-fi-strong">
        <Check className="size-3.5 text-fi-accent-light" aria-hidden="true" />
        <span aria-hidden="true">{you.score ? scoreText(you.score) : you.pick === 'draw' ? 'Draw' : teamCode(you.pick === 'home' ? match.home_team : match.away_team)}</span>
        <span className="sr-only">
            Your pick: {pickLabel(you.pick, match)}
            {you.score && ` ${scoreText(you.score)}`}
        </span>
    </span>
)

const Row = ({ fixture: { match, you }, current, onSelect }) => (
    <button
        type="button"
        data-tour="league-match"
        aria-current={current}
        onClick={() => onSelect(match.id)}
        className={`flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm sm:px-3 ${current ? 'bg-fi-nav' : 'hover:bg-fi-strong/[0.03]'}`}
    >
        <span className="flex min-w-0 flex-1 flex-col gap-1.5 font-semibold text-fi-strong">
            <Team team={match.home_team} />
            <span className="sr-only"> vs </span>
            <Team team={match.away_team} />
        </span>{' '}
        <span className="shrink-0 text-xs tabular-nums text-fi-muted">{formatKickoff(match.utc_date)}</span>{' '}
        <span className="flex w-[72px] shrink-0 justify-end">
            {you ? <Picked you={you} match={match} /> : <span className="inline-flex h-8 items-center rounded-lg border border-fi-muted/50 px-3 text-xs font-semibold text-fi-strong">Pick</span>}
        </span>
    </button>
)

/** The coming week's matches by local day. The first ones only, but always the one that is selected. */
const OpenMatches = ({ fixtures, selected, onSelect }) => {
    const [all, setAll] = useState(false)
    const shown = all ? fixtures : fixtures.filter((f, i) => i < FIRST || f === selected)
    const more = all ? fixtures.length > FIRST : shown.length < fixtures.length
    return (
        <Card role="region" aria-labelledby="open-matches" className={`flex flex-col gap-3 p-3 sm:p-4 ${all ? 'xl:max-h-[680px] xl:overflow-y-auto' : ''}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-2 pt-1 sm:px-3">
                <h3 id="open-matches" className="text-sm font-semibold text-fi-strong">
                    Open matches
                </h3>
                <p className="text-[13px] text-fi-muted">
                    {fixtures.filter((f) => f.you).length} of {fixtures.length} picked
                </p>
            </div>
            {byDay(shown).map(([day, matches]) => (
                <div key={day} className="flex flex-col gap-1">
                    <h4 id={`open-${day}`} className="px-2 text-[13px] font-medium text-fi-muted sm:px-3">
                        {dayLabel(matches[0].match.utc_date)}
                    </h4>
                    <ul aria-labelledby={`open-${day}`} className="flex flex-col gap-1">
                        {matches.map((f) => (
                            <li key={f.match.id}>
                                <Row fixture={f} current={f === selected} onSelect={onSelect} />
                            </li>
                        ))}
                    </ul>
                </div>
            ))}
            {more && (
                <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="min-h-11 rounded-xl text-sm font-semibold text-fi-link hover:text-fi-accent-light">
                    {all ? 'Show fewer' : `Show all ${fixtures.length}`}
                </button>
            )}
        </Card>
    )
}

export default OpenMatches
