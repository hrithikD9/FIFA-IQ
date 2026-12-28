import React, { useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { CLUB_MODEL_TESTED, roundDates, teamName } from '../components/league/labels'
import LastRound from '../components/league/LastRound'
import Leaderboard from '../components/league/Leaderboard'
import LeagueTop from '../components/league/LeagueTop'
import OpenMatches from '../components/league/OpenMatches'
import PickCard from '../components/league/PickCard'
import PageTour from '../components/tour/PageTour'
import { EmptyState, ErrorState, SectionHeader, Skeleton } from '../components/football/ui'
import { useAuth } from '../context/useAuth'
import { useApi } from '../hooks/useApi'
import { useDemoMode } from '../hooks/useDemoMode'
import { fetchLeaderboard, fetchLeagueFixtures, fetchLeagueMe, saveLeaguePick } from '../services/leagueApi'
import { usePageTitle } from '../hooks/usePageTitle'

/** Fan vs AI: pick upcoming results, score points, and see how you do against the model. */
const League = () => {
    usePageTitle('Fan vs AI League')
    const { user } = useAuth()
    const player = { name: user?.fullName || user?.email, photo: user?.avatarUrl }
    const fixtures = useApi('league-fixtures', (signal) => fetchLeagueFixtures(signal))
    const board = useApi('league-leaderboard', (signal) => fetchLeaderboard(signal))
    const me = useApi('league-me', (signal) => fetchLeagueMe(signal))
    const [selectedId, setSelectedId] = useState(useLocation().state?.matchId ?? null) // from the dashboard: the match to pick
    const pickCard = useRef(null)
    const matches = useRef(null)
    const demo = useDemoMode()

    const list = fixtures.data?.fixtures ?? []
    const selected = list.find((f) => f.match.id === selectedId) ?? list[0]
    const select = (id) => {
        setSelectedId(id)
        // Where the matches are below the pick card (phones), go up to it. Beside it, everything is in view already.
        const card = pickCard.current
        if (matches.current.getBoundingClientRect().top < card.getBoundingClientRect().bottom) return
        const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        card.focus({ preventScroll: true })
        card.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
    }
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
                <h1 className="font-display text-3xl font-bold text-fi-strong sm:text-[40px]">Fan vs AI League</h1>
                <p className="mt-1 max-w-3xl text-[15px] text-fi-muted">
                    Pick results before kick-off. The{' '}
                    <Link to="/predict" className="text-fi-accent-light hover:underline">
                        FIFA-IQ model
                    </Link>{' '}
                    picks every match too. Can you beat it?
                </p>
            </header>

            <LeagueTop me={me} board={board} player={player} />

            <section className="flex flex-col gap-4" aria-label="Make your pick">
                <SectionHeader title="Make your pick" />
                {fixtures.error ? (
                    <ErrorState error={fixtures.error} onRetry={fixtures.reload} />
                ) : fixtures.loading && !fixtures.data ? (
                    <Skeleton className="h-[560px]" />
                ) : !selected ? (
                    <EmptyState title="No open matches">New fixtures appear here up to a week before kick-off.</EmptyState>
                ) : (
                    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
                        <div
                            ref={pickCard}
                            role="group"
                            tabIndex={-1}
                            aria-label={`${teamName(selected.match.home_team)} vs ${teamName(selected.match.away_team)}`}
                            className="scroll-mt-[calc(93px+env(safe-area-inset-top))] rounded-2xl outline-none"
                        >
                            <PickCard key={selected.match.id} fixture={selected} onSave={save} />
                        </div>
                        <div ref={matches}>
                            <OpenMatches fixtures={list} selected={selected} onSelect={select} />
                        </div>
                    </div>
                )}
            </section>

            <section className="flex flex-col gap-4" aria-label="Leaderboard">
                <SectionHeader data-tour="league-board" title="Leaderboard" subtitle="This season, ranked by points per finished pick" />
                {demo && <p className="text-sm text-fi-momentum">Leaderboard includes sample demo players.</p>}
                {board.error ? (
                    <ErrorState title="Couldn't load the league" error={board.error} onRetry={board.reload} />
                ) : board.loading && !board.data ? (
                    <Skeleton className="h-60" />
                ) : (
                    <Leaderboard ranked={board.data?.ranked} unranked={board.data?.unranked} minGraded={board.data?.min_graded} onProfileChanged={board.reload} />
                )}
            </section>

            <section className="flex flex-col gap-4" aria-label="Last round">
                <SectionHeader data-tour="league-round" title="Last round" subtitle={me.data ? roundDates(me.data.last_round.start, me.data.last_round.end) : null} />
                {me.error ? (
                    <ErrorState title="Couldn't load the league" error={me.error} onRetry={me.reload} />
                ) : me.loading && !me.data ? (
                    <Skeleton className="h-40" />
                ) : (
                    <LastRound round={me.data?.last_round} player={player} />
                )}
            </section>

            <p className="text-[13px] text-fi-muted">{CLUB_MODEL_TESTED}</p>
        </div>
    )
}

export default League
