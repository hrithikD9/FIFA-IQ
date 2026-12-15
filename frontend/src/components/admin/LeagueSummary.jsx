import React from 'react'
import { Link } from 'react-router-dom'
import { EmptyState } from '../football/ui'
import { calendarDate } from '../../utils/time'

const MAX_PER_PICK = 3 // an exact score

const PerPick = ({ who, stats, bar }) => (
    <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="font-semibold text-fi-strong">{who}</span>
            <span className="tabular-nums text-fi-text">
                <span className="font-display text-lg font-bold text-fi-strong">{stats.per_pick == null ? '—' : stats.per_pick.toFixed(2)}</span>{' '}
                <span className="text-xs text-fi-muted">pts/pick</span>
            </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-fi-inset" aria-hidden="true">
            <div className={`h-full rounded-full ${bar}`} style={{ width: `${((stats.per_pick ?? 0) / MAX_PER_PICK) * 100}%` }} />
        </div>
        <p className="text-xs text-fi-muted tabular-nums">
            {stats.points.toLocaleString()} points from {stats.graded.toLocaleString()} graded pick{stats.graded === 1 ? '' : 's'}
        </p>
    </div>
)

/** Fan vs AI League this season: players, picks this round, and points per graded pick. */
const LeagueSummary = ({ data }) => {
    if (!data.players && !data.model.graded) {
        return <EmptyState title="No league picks this season yet">The model picks fixtures as soon as they are scheduled.</EmptyState>
    }
    return (
        <div className="flex flex-1 flex-col gap-4">
            <dl className="grid grid-cols-2 gap-4">
                <div>
                    <dt className="text-xs text-fi-muted">Players this season</dt>
                    <dd className="font-display text-2xl font-bold tabular-nums text-fi-strong">{data.players.toLocaleString()}</dd>
                </div>
                <div>
                    <dt className="text-xs text-fi-muted">Fan picks this week</dt>
                    <dd className="font-display text-2xl font-bold tabular-nums text-fi-strong">{data.picks_this_round.toLocaleString()}</dd>
                </div>
            </dl>
            <div className="flex flex-col gap-4">
                <PerPick who="FIFA-IQ model" stats={data.model} bar="bg-fi-accent" />
                <PerPick who="Fans" stats={data.fans} bar="bg-fi-opp" />
            </div>
            <p className="mt-auto text-xs text-fi-muted">
                Season from {calendarDate(data.season_start)} · week from {calendarDate(data.round_start)} ·{' '}
                <Link to="/league" className="font-semibold text-fi-link">
                    Leaderboard →
                </Link>
            </p>
        </div>
    )
}

export default LeagueSummary
