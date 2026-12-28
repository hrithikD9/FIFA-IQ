import React, { useCallback, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Scale, Users } from 'lucide-react'
import CompareModal from '../components/players/CompareModal'
import PlayerSearch from '../components/players/PlayerSearch'
import {
    Card,
    CrestBadge,
    EmptyState,
    ErrorState,
    Nation,
    PlayerAvatar,
    Segmented,
    Skeleton,
    StaleNotice,
} from '../components/football/ui'
import PageTour from '../components/tour/PageTour'
import { useApi } from '../hooks/useApi'
import { useFollows } from '../context/useFollows'
import { usePlayerPhotos } from '../hooks/usePlayerPhotos'
import { fetchScorers } from '../services/footballApi'
import { useMyClub } from '../hooks/useMyClub'
import { playerPath } from '../utils/football'
import { usePageTitle } from '../hooks/usePageTitle'

// Same `limit` as the backend's player-stats lookup, so both share one cached
// provider response.
const SCORERS_LIMIT = 100
const SHOWN = 25

const LEAGUES = [
    { value: 'PD', label: 'La Liga' },
    { value: 'PL', label: 'Premier League' },
    { value: 'BL1', label: 'Bundesliga' },
    { value: 'SA', label: 'Serie A' },
    { value: 'FL1', label: 'Ligue 1' },
    { value: 'CL', label: 'Champions League' },
    { value: 'WC', label: 'World Cup' },
]
// National-team competitions: the "team" is a country (no club page to link to).
const NATIONAL = new Set(['WC', 'EC'])

const Players = () => {
    usePageTitle('Players')
    const [code, setCode] = useState('PD')
    const myClub = useMyClub()
    const featuredTeamId = myClub.teamId
    const { data, error, loading, reload } = useApi(`scorers:${code}`, (signal) => fetchScorers(code, SCORERS_LIMIT, signal))
    const scorers = (data?.scorers ?? []).slice(0, SHOWN)
    const photos = usePlayerPhotos(scorers.map((s) => ({ ...s.player, team: s.team?.name })))
    const national = NATIONAL.has(code)
    const { follows } = useFollows()
    const [comparing, setComparing] = useState(false)
    const [compareMounted, setCompareMounted] = useState(false)
    const compareButton = useRef(null)
    const openCompare = () => {
        setCompareMounted(true)
        setComparing(true)
    }
    const closeCompare = useCallback(() => {
        setComparing(false)
        compareButton.current?.focus()
    }, [])

    // Comparison quick picks: players you follow, then this table's top scorers.
    const suggestions = useMemo(() => {
        const followed = (follows ?? [])
            .filter((f) => f.entity_type === 'player')
            .map((f) => ({
                id: f.entity_id,
                name: f.name,
                teamId: f.meta?.team_id ?? null,
                photo_url: f.crest ?? null,
                position_group: f.meta?.position_group ?? null,
                followed: true,
            }))
        const top = national
            ? []
            : scorers.map((s) => ({
                  id: s.player.id,
                  name: s.player.name,
                  teamId: s.team?.id ?? null,
                  photo_url: photos[s.player.id] ?? null,
                  position_group: s.player.position_group ?? null,
              }))
        const seen = new Set()
        return [...followed, ...top].filter((p) => !seen.has(p.id) && seen.add(p.id))
    }, [follows, scorers, photos, national])

    return (
        <div className="flex flex-col gap-6">
            <PageTour id="players" ready={Boolean(data)} />
            <header className="flex flex-wrap items-end justify-between gap-5">
                <div className="max-w-2xl">
                    <h1 className="font-display text-4xl font-bold text-fi-strong sm:text-[44px]">Players</h1>
                    <p className="mt-2 text-[15px] leading-relaxed text-fi-muted">
                        Find any club or national-team player, compare two of them, or browse this season&apos;s leading
                        scorers.
                    </p>
                </div>
                {featuredTeamId && (
                    <Link
                        to={`/teams/${featuredTeamId}?tab=squad`}
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-fi-border bg-fi-surface px-4 text-sm font-semibold text-fi-strong hover:border-fi-accent/50"
                    >
                        <Users className="size-4 text-fi-accent" aria-hidden="true" /> {myClub.name ?? 'Featured club'} squad
                    </Link>
                )}
            </header>

            <div className="flex items-stretch gap-3">
                <PlayerSearch className="min-w-0 flex-1" />
                <button
                    ref={compareButton}
                    data-tour="players-compare"
                    type="button"
                    onClick={openCompare}
                    aria-haspopup="dialog"
                    aria-expanded={comparing}
                    title="Compare two players"
                    className="group inline-flex min-h-14 shrink-0 items-center gap-2.5 rounded-xl border border-fi-accent/40 bg-fi-accent/10 px-4 font-semibold text-fi-strong transition-colors hover:border-fi-accent hover:bg-fi-accent/20 sm:px-5"
                >
                    <Scale className="size-5 text-fi-accent-light transition-transform group-hover:-rotate-6" aria-hidden="true" />
                    <span className="max-sm:sr-only">Compare players</span>
                </button>
            </div>
            {compareMounted && <CompareModal open={comparing} onClose={closeCompare} suggestions={suggestions} />}

            <h2 className="mt-2 font-display text-2xl font-bold text-fi-strong">Leading scorers</h2>
            <Segmented options={LEAGUES} value={code} onChange={setCode} label="Competition" className="self-start" data-tour="players-league" />

            <StaleNotice meta={data?.meta} />

            {error ? (
                <ErrorState error={error} onRetry={reload} />
            ) : loading && !data ? (
                <Skeleton className="h-[560px]" />
            ) : scorers.length === 0 ? (
                <EmptyState title="No scorers recorded yet">The season may not have started for this competition.</EmptyState>
            ) : (
                <Card className="overflow-hidden">
                    <div className="no-scrollbar overflow-x-auto">
                        <table className="w-full min-w-[640px] text-sm">
                            <thead>
                                <tr className="border-b border-fi-border text-[11px] uppercase tracking-wider text-fi-muted">
                                    <th className="w-12 px-4 py-3 text-left font-semibold">#</th>
                                    <th className="py-3 text-left font-semibold">Player</th>
                                    <th className="py-3 text-left font-semibold">Team</th>
                                    <th className="px-3 py-3 text-right font-semibold">Apps</th>
                                    <th className="px-3 py-3 text-right font-semibold">Goals</th>
                                    <th className="px-3 py-3 text-right font-semibold">Assists</th>
                                    <th className="px-4 py-3 text-right font-semibold">Pens</th>
                                </tr>
                            </thead>
                            <tbody>
                                {scorers.map((s, i) => {
                                    // Shared ranks for equal goals.
                                    const rank = scorers.findIndex((x) => x.goals === s.goals) + 1
                                    const featured = s.team?.id === featuredTeamId
                                    return (
                                        <tr
                                            key={s.player.id}
                                            className={`border-b border-fi-border/50 last:border-0 ${featured ? 'bg-fi-accent/[0.06]' : ''}`}
                                        >
                                            <td className="px-4 py-3 text-fi-muted tabular-nums">
                                                {i > 0 && scorers[i - 1].goals === s.goals ? '' : rank}
                                            </td>
                                            <td className="py-3">
                                                <Link
                                                    to={playerPath(s.player.id, national ? null : s.team?.id)}
                                                    className="flex items-center gap-3 font-semibold text-fi-strong hover:text-fi-accent-light"
                                                >
                                                    <PlayerAvatar name={s.player.name} photoUrl={photos[s.player.id]} size="sm" />
                                                    <span>
                                                        {s.player.name}
                                                        {s.player.nationality && (
                                                            <span className="mt-0.5 block text-xs font-normal text-fi-muted">
                                                                <Nation name={s.player.nationality} />
                                                            </span>
                                                        )}
                                                    </span>
                                                </Link>
                                            </td>
                                            <td className="py-3">
                                                {national ? (
                                                    <span className="flex items-center gap-2 text-fi-text">
                                                        <CrestBadge team={s.team} size="sm" />
                                                        {s.team?.short_name}
                                                    </span>
                                                ) : (
                                                    <Link
                                                        to={`/teams/${s.team?.id}`}
                                                        className="flex items-center gap-2 text-fi-text hover:text-fi-accent-light"
                                                    >
                                                        <CrestBadge team={s.team} size="sm" />
                                                        {s.team?.short_name}
                                                    </Link>
                                                )}
                                            </td>
                                            <td className="px-3 py-3 text-right tabular-nums">{s.played ?? '—'}</td>
                                            <td className="px-3 py-3 text-right font-display text-base font-bold tabular-nums text-fi-strong">
                                                {s.goals}
                                            </td>
                                            <td className="px-3 py-3 text-right tabular-nums">{s.assists}</td>
                                            <td className="px-4 py-3 text-right tabular-nums text-fi-muted">{s.penalties}</td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                </Card>
            )}
        </div>
    )
}

export default Players
