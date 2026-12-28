import React, { useState } from 'react'
import { teamCode } from '../../utils/football'
import { Card, CrestBadge, EmptyState, PlayerAvatar, Segmented } from '../football/ui'
import IqMark from './IqMark'
import { pickLabel, scoreText, teamName } from './labels'

const VIEWS = [
    { value: 'mine', label: 'Your picks' },
    { value: 'all', label: 'All matches' },
]
const POINTS = { 3: 'bg-fi-win text-fi-bg', 1: 'border border-fi-win text-fi-win', 0: 'bg-fi-inset text-fi-muted' }

const Points = ({ value }) => (
    <span className={`inline-flex h-6 min-w-7 items-center justify-center rounded-md px-1.5 text-xs font-semibold tabular-nums ${POINTS[value] ?? POINTS[0]}`}>
        <span aria-hidden="true">{value ? `+${value}` : 0}</span>
        <span className="sr-only">
            {value} {value === 1 ? 'point' : 'points'}
        </span>
    </span>
)

/** One side's pick: the score, or the result if no score was given, and its points once there is a result. */
const Pick = ({ mark, whose, value, match }) => (
    <span className="flex items-center gap-2 md:w-36">
        {mark}
        <span className="sr-only">{whose}: </span>
        {value ? (
            <>
                <span className="font-semibold whitespace-nowrap tabular-nums text-fi-strong">
                    {value.score ? (
                        scoreText(value.score)
                    ) : (
                        <>
                            <span aria-hidden="true">{value.pick === 'draw' ? 'Draw' : `${teamCode(match[`${value.pick}_team`])} win`}</span>
                            <span className="sr-only">{pickLabel(value.pick, match)}</span>
                        </>
                    )}
                </span>
                {value.points != null && <Points value={value.points} />}
            </>
        ) : (
            <span className="whitespace-nowrap text-fi-muted">No pick</span>
        )}
    </span>
)

const Team = ({ team, end = false }) => (
    <span className={`flex min-w-0 items-center gap-1.5 font-semibold text-fi-strong max-[359px]:text-[13px] sm:gap-2 ${end ? 'flex-row-reverse text-right' : ''}`}>
        <CrestBadge team={team} size="xs" />
        <span className="min-w-0 wrap-anywhere">{teamName(team)}</span>
    </span>
)

const Match = ({ row, player }) => {
    // The crests come from saved football data; a team that isn't there has its name and its letters.
    const match = { home_team: { name: row.home_team, ...row.home }, away_team: { name: row.away_team, ...row.away } }
    return (
        <li className="flex flex-col items-center gap-3 border-t border-fi-border px-2 py-3.5 text-sm sm:px-5 md:flex-row md:gap-6">
            <div className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-2.5 md:flex-1">
                <Team team={match.home_team} end />
                <span className={`rounded-lg bg-fi-inset px-2.5 py-1 whitespace-nowrap ${row.result ? 'font-display text-lg leading-6 font-bold tabular-nums text-fi-strong' : 'text-xs text-fi-muted'}`}>
                    {row.result ? scoreText(row.result) : 'Pending'}
                </span>
                <Team team={match.away_team} />
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-6 gap-y-2">
                <Pick whose="Your pick" mark={<PlayerAvatar name={player.name} photoUrl={player.photo} className="size-6! text-[9px]!" />} value={row.you} match={match} />
                <Pick whose="The model’s pick" mark={<IqMark size="sm" />} value={row.model} match={match} />
            </div>
        </li>
    )
}

const total = (matches, side) => matches.reduce((sum, m) => sum + (m[side]?.points ?? 0), 0)

/** Last round's matches: the result, your pick and the model's, with points. */
const LastRound = ({ round, player }) => {
    const matches = round?.matches ?? []
    const mine = matches.filter((m) => m.you)
    const [chosen, setChosen] = useState(null)
    const view = chosen ?? (mine.length ? 'mine' : 'all')
    if (!matches.length) {
        return (
            <EmptyState title="No finished round yet">
                Once a Monday-to-Sunday round is over, its results and your picks against the model&apos;s show here.
            </EmptyState>
        )
    }
    const shown = view === 'mine' ? mine : matches
    return (
        <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 sm:px-5 sm:py-4">
                <Segmented options={VIEWS} value={view} onChange={setChosen} label="Matches to show" />
                {view === 'mine' && mine.length > 0 && (
                    <p className="text-sm text-fi-text">
                        You <b className="text-fi-strong">{total(mine, 'you')}</b>, model <b className="text-fi-strong">{total(mine, 'model')}</b> on these matches
                    </p>
                )}
            </div>
            {shown.length ? (
                <ul aria-label={view === 'mine' ? 'Your picks' : 'All matches'}>
                    {shown.map((m) => (
                        <Match key={m.external_match_id} row={m} player={player} />
                    ))}
                </ul>
            ) : (
                <p className="border-t border-fi-border px-5 py-6 text-sm text-fi-muted">You didn’t pick a match in this round.</p>
            )}
        </Card>
    )
}

export default LastRound
