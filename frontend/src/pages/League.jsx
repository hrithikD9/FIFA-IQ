import React, { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import LastRoundTable from '../components/league/LastRoundTable'
import Leaderboard from '../components/league/Leaderboard'
import HeadToHead from '../components/league/HeadToHead'
import { CLUB_MODEL_TESTED, pickLabel } from '../components/league/labels'
import PickCard from '../components/league/PickCard'
import PageTour from '../components/tour/PageTour'
import { Card, EmptyState, ErrorState, SectionHeader, Skeleton } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { useDemoMode } from '../hooks/useDemoMode'
import { fetchLeaderboard, fetchLeagueFixtures, fetchLeagueMe, saveLeaguePick } from '../services/leagueApi'
import { formatKickoff, formatMatchDate } from '../utils/football'
import { usePageTitle } from '../hooks/usePageTitle'

/** Fan vs AI: pick upcoming results, score points, and see how you do against the model. */
const League = () => {
    usePageTitle('Fan vs AI League')
    const fixtures = useApi('league-fixtures', (signal) => fetchLeagueFixtures(signal))
    const board = useApi('league-leaderboard', (signal) => fetchLeaderboard(signal))
    const me = useApi('league-me', (signal) => fetchLeagueMe(signal))
    const [selectedId, setSelectedId] = useState(useLocation().state?.matchId ?? null) // from the dashboard: the match to pick
    const demo = useDemoMode()

    const list = fixtures.data?.fixtures ?? []
    const selected = list.find((f) => f.match.id === selectedId) ?? list[0]
    const save = async (pick) => {
        await saveLeaguePick(pick)
        fixtures.reload()
        board.reload()
        me.reload()
    }

    return (
        <div className="flex flex-col gap-8">
            <PageTour id="league" ready={Boolean(fixtures.data && board.data && me.data)} />
            <header>
                <h1 className="font-display text-3xl font-bold text-fi-strong sm:text-[40px]">Prediction League</h1>
                <p className="mt-1 max-w-3xl text-[15px] text-fi-muted">
                    Fan vs AI: pick the result of upcoming matches before kick-off, with 3 points for the exact score and 1 for the
                    right result. The FIFA-IQ model picks every match too, with club Elo for club games and the{' '}
                    <Link to="/predict" className="text-fi-accent-light hover:underline">
                        deep-learning model
                    </Link>{' '}
                    for internationals.
                </p>
                <p className="mt-2 text-xs text-fi-muted">{CLUB_MODEL_TESTED}</p>
            </header>

            <section className="flex flex-col gap-4" aria-label="Next match">
                <SectionHeader title="Make your pick" subtitle="Open matches for the next week" />
                {fixtures.error ? (
                    <ErrorState error={fixtures.error} onRetry={fixtures.reload} />
                ) : fixtures.loading && !fixtures.data ? (
                    <Skeleton className="h-80" />
                ) : !selected ? (
                    <EmptyState title="No open matches">New fixtures appear here up to a week before kick-off.</EmptyState>
                ) : (
                    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
                        <PickCard key={selected.match.id} fixture={selected} onSave={save} />
                        <Card className="flex max-h-[520px] flex-col gap-1 overflow-y-auto p-2">
                            {list.map((f) => (
                                <button
                                    key={f.match.id}
                                    type="button"
                                    data-tour="league-match"
                                    onClick={() => setSelectedId(f.match.id)}
                                    aria-current={f === selected}
                                    className={`flex flex-col items-start gap-0.5 rounded-xl px-3 py-2 text-left text-sm ${
                                        f === selected ? 'bg-fi-nav text-fi-strong' : 'text-fi-text hover:bg-fi-strong/[0.03]'
                                    }`}
                                >
                                    <span className="font-medium">
                                        {f.match.home_team.short_name || f.match.home_team.name} vs{' '}
                                        {f.match.away_team.short_name || f.match.away_team.name}
                                    </span>
                                    <span className="text-xs text-fi-muted">
                                        {formatMatchDate(f.match.utc_date)} · {formatKickoff(f.match.utc_date)}
                                        {f.you ? ` · You: ${pickLabel(f.you.pick, f.match)}` : ''}
                                    </span>
                                </button>
                            ))}
                        </Card>
                    </div>
                )}
            </section>

            <section className="flex flex-col gap-4" aria-label="Leaderboard">
                <SectionHeader
                    data-tour="league-board"
                    title="Leaderboard"
                    subtitle={board.data ? `Season since ${board.data.season_start} · ranked by points per graded pick` : null}
                />
                {demo && <p className="text-sm text-fi-momentum">Leaderboard includes sample demo players.</p>}
                {me.data?.head_to_head && <HeadToHead duel={me.data.head_to_head} />}
                {board.error ? (
                    <ErrorState title="Couldn't load the league" error={board.error} onRetry={board.reload} />
                ) : board.loading && !board.data ? (
                    <Skeleton className="h-60" />
                ) : (
                    <Leaderboard ranked={board.data?.ranked} unranked={board.data?.unranked} minGraded={board.data?.min_graded} onProfileChanged={board.reload} />
                )}
            </section>

            <section className="flex flex-col gap-4" aria-label="Last round">
                <SectionHeader
                    data-tour="league-round"
                    title="Last round"
                    subtitle={me.data ? `${me.data.last_round.start} to ${me.data.last_round.end}` : null}
                />
                {me.error ? (
                    <ErrorState title="Couldn't load the league" error={me.error} onRetry={me.reload} />
                ) : me.loading && !me.data ? (
                    <Skeleton className="h-40" />
                ) : (
                    <LastRoundTable round={me.data?.last_round} />
                )}
            </section>
        </div>
    )
}

export default League
