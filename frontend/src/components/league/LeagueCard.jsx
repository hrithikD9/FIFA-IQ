import React from 'react'
import { Link } from 'react-router-dom'
import { useApi } from '../../hooks/useApi'
import { fetchLeaderboard, fetchLeagueFixtures, fetchLeagueMe } from '../../services/leagueApi'
import { formatKickoff, formatMatchDate, fromIsoDate, ordinal, relativeDayLabel, toIsoDate } from '../../utils/football'
import { Button, Card, CrestBadge, Inset, SectionHeader, Skeleton } from '../football/ui'
import { teamName } from './labels'

const points = (n) => `${n === 1 ? 'point' : 'points'} this season`

/** "Saturday 21:00", "today 21:00"; the date from a week on, when the weekday would be taken for today. */
const kickoffText = (utc) => {
    const date = new Date(utc)
    const days = Math.round((fromIsoDate(toIsoDate(date)) - fromIsoDate(toIsoDate(new Date()))) / 86_400_000)
    const day = days > 6 ? formatMatchDate(utc) : days < 2 ? relativeDayLabel(date).toLowerCase() : relativeDayLabel(date)
    return `${day} ${formatKickoff(utc)}`
}

const Bar = ({ share, tone }) => (
    <span className="h-2 flex-1 overflow-hidden rounded-full bg-fi-inset" aria-hidden="true">
        <span className={`block h-full rounded-full ${tone}`} style={{ width: `${share * 100}%` }} />
    </span>
)

const Big = ({ value, caption }) => (
    <div>
        <p className="font-display text-5xl leading-none font-bold text-fi-strong">{value}</p>
        <p className="mt-2 text-sm text-fi-muted">{caption}</p>
    </div>
)

const Duel = ({ duel }) => {
    const best = Math.max(duel.you, duel.model, 1)
    const row = (label, value, tone, look) => (
        <div className="flex items-center gap-3">
            <dt className={`w-12 shrink-0 text-sm ${look}`}>{label}</dt>
            <dd className="flex min-w-0 flex-1 items-center gap-3">
                <Bar share={value / best} tone={tone} />
                <span className="min-w-6 text-right font-display text-lg font-bold tabular-nums text-fi-strong">{value}</span>
            </dd>
        </div>
    )
    return (
        <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm text-fi-muted">
                Points on the {duel.matches === 1 ? 'match' : `${duel.matches} matches`} you picked
            </p>
            <dl className="flex flex-col gap-2">
                {row('You', duel.you, 'bg-fi-accent', 'font-semibold text-fi-strong')}
                {row('Model', duel.model, 'bg-fi-opp', 'text-fi-muted')}
            </dl>
        </div>
    )
}

const ToARank = ({ graded, needed }) => (
    <div className="flex min-w-0 flex-col gap-2">
        <p className="text-sm text-fi-text">
            {needed - graded} more finished {needed - graded === 1 ? 'pick' : 'picks'} and you get a rank.
        </p>
        <span className="flex">
            <Bar share={graded / needed} tone="bg-fi-accent" />
        </span>
        <p className="text-xs text-fi-muted">
            {graded} of {needed}
        </p>
    </div>
)

const Team = ({ team }) => (
    <span className="flex min-w-0 items-center gap-2">
        <CrestBadge team={team} size="sm" />
        <span className="min-w-0 font-semibold wrap-anywhere text-fi-strong">{teamName(team)}</span>
    </span>
)

const NextPick = ({ fixtures }) => {
    const next = fixtures.find((f) => !f.you)?.match
    if (!next) {
        return (
            <Inset className="flex flex-col gap-1 p-4">
                <p className="text-[15px] font-semibold text-fi-strong">{fixtures.length ? 'You have picked every open match' : 'No open matches right now'}</p>
                <p className="text-[13px] text-fi-muted">New ones come up to a week before kick-off.</p>
            </Inset>
        )
    }
    return (
        <Inset className="flex flex-col gap-2.5 p-4">
            <p className="text-[13px] text-fi-muted">Next match without your pick</p>
            <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[15px]">
                <Team team={next.home_team} /> <span className="text-fi-muted">vs</span> <Team team={next.away_team} />
            </p>
            <p className="text-[13px] text-fi-text">Kick-off {kickoffText(next.utc_date)}</p>
            <Link
                to="/league"
                state={{ matchId: next.id }}
                className="mt-1 inline-flex min-h-11 items-center justify-center rounded-xl bg-fi-accent px-4 text-sm font-semibold text-fi-on-accent hover:bg-fi-accent-hover"
            >
                Make your pick
            </Link>
        </Inset>
    )
}

const Standing = ({ board, duel, fixtures }) => {
    const me = [...board.ranked, ...board.unranked].find((e) => e.is_you)
    const grid = 'grid items-center gap-6 md:gap-8'
    if (!me) {
        return (
            <div className={`${grid} md:grid-cols-[minmax(0,1fr)_minmax(0,320px)]`}>
                <div className="flex max-w-md flex-col gap-2">
                    <p className="font-display text-2xl font-bold text-fi-strong">Can you beat the model?</p>
                    <p className="text-sm leading-relaxed text-fi-muted">Pick results before kick-off: 3 points for the exact score, 1 for the right result.</p>
                </div>
                <NextPick fixtures={fixtures} />
            </div>
        )
    }
    return (
        <div className={`${grid} md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,320px)]`}>
            {me.rank ? (
                <Big value={ordinal(me.rank)} caption={`of ${board.ranked.length} · ${me.points} ${points(me.points)}`} />
            ) : (
                <Big value={me.points} caption={points(me.points)} />
            )}
            {!me.rank ? <ToARank graded={me.graded} needed={board.min_graded} /> : duel?.matches ? <Duel duel={duel} /> : <span className="max-lg:hidden" />}
            <div className="min-w-0 md:max-lg:col-span-2">
                <NextPick fixtures={fixtures} />
            </div>
        </div>
    )
}

/**
 * The Fan vs AI League on the dashboard: rank, points against the model, and the next match to pick. `ready`: the dashboard's own data
 * has come (or failed); only then does it ask for the league.
 */
const LeagueCard = ({ ready }) => {
    const board = useApi(ready ? 'league-leaderboard' : null, (signal) => fetchLeaderboard(signal))
    const me = useApi(ready ? 'league-me' : null, (signal) => fetchLeagueMe(signal))
    const fixtures = useApi(ready ? 'league-fixtures' : null, (signal) => fetchLeagueFixtures(signal))
    const all = [board, me, fixtures]
    const failed = all.filter((q) => q.error)

    return (
        <Card role="region" aria-label="Fan vs AI League" className="flex flex-col gap-4 p-5 sm:p-6">
            <SectionHeader
                title="Fan vs AI League"
                right={
                    <Link to="/league" className="text-sm font-semibold text-fi-link hover:text-fi-accent-light">
                        Open league
                    </Link>
                }
            />
            {failed.length > 0 ? (
                <div className="flex flex-wrap items-center gap-3 text-sm text-fi-muted">
                    The league can’t be loaded right now.
                    <Button onClick={() => failed.forEach((q) => q.reload())} disabled={failed.some((q) => q.loading)}>
                        Try again
                    </Button>
                </div>
            ) : all.every((q) => q.data) ? (
                <Standing board={board.data} duel={me.data.head_to_head} fixtures={fixtures.data.fixtures} />
            ) : (
                <Skeleton className="h-80 md:h-44" />
            )}
        </Card>
    )
}

export default LeagueCard
