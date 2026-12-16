import React, { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, Flame, Goal, Sparkles, Star } from 'lucide-react'
import ProbabilitySplit from '../football/ProbabilitySplit'
import { Card, CrestBadge, FormChips, Inset, Pill, PlayerAvatar, Skeleton } from '../football/ui'
import { formatKickoff, formatMatchDate, ordinal, playerPath, splitPercents } from '../../utils/football'

const SLIDE_MS = 3000
const LEAGUE_NAMES = { PD: 'La Liga', PL: 'Premier League', BL1: 'Bundesliga', SA: 'Serie A', FL1: 'Ligue 1' }

const SlideHeader = ({ icon, label, caption }) => {
    const Icon = icon
    return (
        <div className="flex flex-wrap items-center justify-between gap-2">
            <Pill tone="accent">
                <Icon className="size-3.5" aria-hidden="true" /> {label}
            </Pill>
            {caption && <span className="text-xs text-fi-muted">{caption}</span>}
        </div>
    )
}

const SlideLink = ({ to, children }) => (
    <Link
        to={to}
        className="mt-auto inline-flex items-center gap-1.5 self-start text-sm font-semibold text-fi-link hover:text-fi-accent-light"
    >
        {children} <ArrowRight className="size-4" aria-hidden="true" />
    </Link>
)

// -- slides ----------------------------------------------------------------------

const ModelCheckSlide = ({ ex }) => {
    const p = ex.prediction
    const pick = p.home >= p.away && p.home >= p.draw ? 'home' : p.away >= p.draw ? 'away' : 'draw'
    const actual = ex.result.home > ex.result.away ? 'home' : ex.result.home < ex.result.away ? 'away' : 'draw'
    const pickName = pick === 'home' ? ex.home_team : pick === 'away' ? ex.away_team : 'Draw'
    const date = new Date(`${ex.date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

    return (
        <>
            <SlideHeader icon={Sparkles} label="Model check" caption={`${ex.title} · ${date}`} />
            <div className="flex items-center justify-between gap-3">
                {[ex.home_team, ex.away_team].map((team) => (
                    <div key={team} className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center">
                        <CrestBadge team={{ name: team, crest: ex.flags?.[team] }} size="lg" className="rounded-2xl" />
                        <span className="truncate font-display text-lg font-bold text-fi-strong">{team}</span>
                    </div>
                ))}
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
                {[
                    [ex.home_team, 'text-fi-accent-light'],
                    ['Draw', 'text-fi-text'],
                    [ex.away_team, 'text-fi-opp'],
                ].map(([label, tone], i) => (
                    <Inset key={label} className="px-2 py-3">
                        <p className={`font-display text-2xl font-bold ${tone}`}>{splitPercents(p.home, p.draw, p.away)[i]}%</p>
                        <p className="truncate text-xs text-fi-muted">{label}</p>
                    </Inset>
                ))}
            </div>
            <ProbabilitySplit home={p.home} draw={p.draw} away={p.away} homeLabel={ex.home_team} awayLabel={ex.away_team} compact />
            <Inset className="flex items-center gap-3 p-4">
                <CheckCircle2 className={`size-5 shrink-0 ${pick === actual ? 'text-fi-win' : 'text-fi-muted'}`} aria-hidden="true" />
                <p className="text-sm text-fi-text">
                    Model pick before kick-off: <span className="font-semibold text-fi-strong">{pickName}</span>. Final score:{' '}
                    <span className="font-semibold text-fi-strong">
                        {ex.home_team} {ex.result.home}–{ex.result.away} {ex.away_team}
                    </span>
                    .
                </p>
            </Inset>
            <p className="text-xs text-fi-muted">
                Predicted using only matches played before the final. Elo {ex.factors.elo_home} vs {ex.factors.elo_away}; form{' '}
                {ex.factors.ppg_home.toFixed(1)} vs {ex.factors.ppg_away.toFixed(1)} points per game.
            </p>
            <SlideLink to="/predict">Predict a match</SlideLink>
        </>
    )
}

const FeaturedSlide = ({ f }) => {
    const { team, next_match: next, last_match: last, table } = f
    const lastScore = last && last.score?.home != null ? `${last.home_team?.short_name} ${last.score.home}–${last.score.away} ${last.away_team?.short_name}` : null
    return (
        <>
            <SlideHeader icon={Star} label="Featured club" caption={table ? LEAGUE_NAMES[table.league] ?? table.league_name : null} />
            <Link to={`/teams/${team.id}`} className="group flex items-center gap-4 rounded-xl">
                <CrestBadge team={team} size="xl" className="rounded-2xl" />
                <div className="flex min-w-0 flex-col gap-1.5">
                    <p className="font-display text-2xl font-bold text-fi-strong group-hover:text-fi-accent-light sm:text-3xl">{team.name}</p>
                    {table && (
                        <p className="text-sm text-fi-muted">
                            <span className="font-semibold text-fi-strong">{ordinal(table.position)}</span> of {table.of} ·{' '}
                            <span className="font-semibold text-fi-strong">{table.points}</span> pts
                        </p>
                    )}
                    {f.form?.length > 0 && <FormChips form={f.form} />}
                </div>
            </Link>

            {next ? (
                <Link to={`/results/${next.id}`} className="block rounded-xl border border-fi-border/70 bg-fi-inset p-4 transition-colors hover:border-fi-accent/40">
                    <p className="flex items-center justify-between gap-2 text-xs text-fi-muted">
                        <span className="font-semibold uppercase tracking-[0.12em]">Next match</span>
                        <span className="truncate">{next.competition?.name}</span>
                    </p>
                    <div className="mt-3 flex items-center gap-3">
                        <CrestBadge team={next.home_team} size="md" />
                        <div className="min-w-0 flex-1 text-center">
                            <p className="truncate font-semibold text-fi-strong">
                                {next.home_team?.short_name} <span className="text-fi-muted">vs</span> {next.away_team?.short_name}
                            </p>
                            <p className="text-sm text-fi-muted">
                                {formatMatchDate(next.utc_date)} · {formatKickoff(next.utc_date)}
                            </p>
                        </div>
                        <CrestBadge team={next.away_team} size="md" />
                    </div>

                </Link>
            ) : (
                <Inset className="p-4 text-sm text-fi-muted">No upcoming match scheduled yet.</Inset>
            )}

            {table?.rows?.length > 0 && (
                <table className="w-full text-sm" aria-label={`${LEAGUE_NAMES[table.league] ?? table.league_name} table`}>
                    <thead>
                        <tr className="text-[11px] uppercase tracking-wider text-fi-muted">
                            <th className="w-8 pb-1.5 text-left font-semibold">#</th>
                            <th className="pb-1.5 text-left font-semibold">Club</th>
                            <th className="w-10 pb-1.5 text-right font-semibold">P</th>
                            <th className="w-12 pb-1.5 text-right font-semibold">GD</th>
                            <th className="w-12 pb-1.5 text-right font-semibold">Pts</th>
                        </tr>
                    </thead>
                    <tbody>
                        {table.rows.map((r) => {
                            const mine = r.team?.id === team.id
                            return (
                                <tr key={r.team?.id} className={`border-t border-fi-border/50 ${mine ? 'text-fi-strong' : 'text-fi-text'}`}>
                                    <td className={`py-1.5 tabular-nums ${mine ? 'font-bold text-fi-accent-light' : 'text-fi-muted'}`}>{r.position}</td>
                                    <td className="py-1.5">
                                        <span className="flex min-w-0 items-center gap-2">
                                            <CrestBadge team={r.team} size="xs" />
                                            <span className={`truncate ${mine ? 'font-semibold' : ''}`}>{r.team?.short_name}</span>
                                        </span>
                                    </td>
                                    <td className="py-1.5 text-right tabular-nums text-fi-muted">{r.played}</td>
                                    <td className="py-1.5 text-right tabular-nums text-fi-muted">
                                        {r.goal_difference > 0 ? `+${r.goal_difference}` : r.goal_difference}
                                    </td>
                                    <td className="py-1.5 text-right font-semibold tabular-nums">{r.points}</td>
                                </tr>
                            )
                        })}
                    </tbody>
                </table>
            )}

            {lastScore && (
                <p className="text-sm text-fi-muted">
                    Last result:{' '}
                    <Link to={`/results/${last.id}`} className="font-semibold text-fi-strong hover:text-fi-accent-light">
                        {lastScore}
                    </Link>
                </p>
            )}
            <SlideLink to={`/teams/${team.id}`}>Squad, form and fixtures</SlideLink>
        </>
    )
}

const Place = ({ place }) =>
    place ? (
        <span className="max-w-full truncate text-xs text-fi-muted">
            {ordinal(place.position)} in {LEAGUE_NAMES[place.league] ?? place.league}
        </span>
    ) : null

const BigMatchesSlide = ({ items }) => (
    <>
        <SlideHeader icon={Flame} label="Big matches this week" caption="Ranked by league position" />
        <ol className="flex flex-col gap-3">
            {items.map(({ match: m, home_place: hp, away_place: ap }, i) => (
                <li key={m.id}>
                    <Link
                        to={`/results/${m.id}`}
                        className="flex flex-col gap-3 rounded-xl border border-fi-border/70 bg-fi-inset p-4 transition-colors hover:border-fi-accent/40"
                    >
                        <p className="flex items-center justify-between gap-2 text-xs text-fi-muted">
                            <span className="flex items-center gap-2">
                                <span className="font-display font-bold text-fi-accent">{i + 1}</span>
                                <span className="truncate">{m.competition?.name}</span>
                            </span>
                            <span className="shrink-0">
                                {formatMatchDate(m.utc_date)} · {formatKickoff(m.utc_date)}
                            </span>
                        </p>
                        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
                            <div className="flex min-w-0 items-center gap-2.5">
                                <CrestBadge team={m.home_team} size="sm" />
                                <div className="flex min-w-0 flex-col">
                                    <span className="truncate font-semibold text-fi-strong">{m.home_team?.short_name}</span>
                                    <Place place={hp} />
                                </div>
                            </div>
                            <span className="text-xs font-semibold text-fi-muted">vs</span>
                            <div className="flex min-w-0 flex-row-reverse items-center gap-2.5 text-right">
                                <CrestBadge team={m.away_team} size="sm" />
                                <div className="flex min-w-0 flex-col items-end">
                                    <span className="truncate font-semibold text-fi-strong">{m.away_team?.short_name}</span>
                                    <Place place={ap} />
                                </div>
                            </div>
                        </div>
                    </Link>
                </li>
            ))}
        </ol>
        <SlideLink to="/fixtures">All fixtures</SlideLink>
    </>
)

const ScorersSlide = ({ items }) => (
    <>
        <SlideHeader icon={Goal} label="Top scorers" caption="Europe’s top 5 leagues · this season" />
        <ol className="flex flex-col gap-2">
            {items.map((s, i) => (
                <li key={s.player.id}>
                    <Link
                        to={playerPath(s.player.id, s.team?.id)}
                        className={`flex items-center gap-3 rounded-xl border p-3 transition-colors hover:border-fi-accent/40 ${
                            i === 0 ? 'border-fi-accent/30 bg-fi-accent/[0.06]' : 'border-fi-border/70 bg-fi-inset'
                        }`}
                    >
                        <span className="w-4 text-center font-display text-sm font-bold text-fi-muted">{i + 1}</span>
                        <PlayerAvatar name={s.player.name} photoUrl={s.photo_url} size="sm" />
                        <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold text-fi-strong">{s.player.name}</p>
                            <p className="flex items-center gap-1.5 text-xs text-fi-muted">
                                <CrestBadge team={s.team} size="xs" />
                                <span className="truncate">
                                    {s.team?.short_name} · {s.competition?.name}
                                </span>
                            </p>
                        </div>
                        <div className="shrink-0 text-right">
                            <p className="font-display text-2xl leading-none font-bold text-fi-strong">{s.goals}</p>
                            <p className="text-[11px] text-fi-muted">{s.played ? `in ${s.played} games` : 'goals'}</p>
                        </div>
                    </Link>
                </li>
            ))}
        </ol>
        <SlideLink to="/players">Explore players</SlideLink>
    </>
)

// -- carousel --------------------------------------------------------------------

/**
 * Transition style. 'deck' (default): stacked cards, the front card flicks away
 * and the next one rises into place. 'slide': the previous style, one card whose
 * content slides in. Set VITE_HOME_CAROUSEL_STYLE=slide in frontend/.env to go back.
 */
const CAROUSEL_STYLE = import.meta.env.VITE_HOME_CAROUSEL_STYLE === 'slide' ? 'slide' : 'deck'

// Deck: how the cards behind the front one sit (they peek out below it).
const DECK_BEHIND = [
    { transform: 'none', zIndex: 30 },
    { transform: 'translateY(14px) scale(0.95)', zIndex: 20 },
    { transform: 'translateY(28px) scale(0.9)', zIndex: 10 },
]
const DECK_HIDDEN = { transform: 'translateY(28px) scale(0.9)', zIndex: 0, opacity: 0 }

const isKeyboardFocus = (el) => {
    try {
        return el.matches(':focus-visible')
    } catch {
        return false
    }
}

const Controls = ({ slides, active, paused, go }) => (
    <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5">
            <div className="flex items-center gap-1.5" role="tablist" aria-label="Choose a highlight">
                {slides.map((s, i) => (
                    <button
                        key={s.id}
                        type="button"
                        role="tab"
                        aria-selected={i === active}
                        aria-label={s.label}
                        onClick={() => i !== active && go(i, i > active ? 'next' : 'prev')}
                        className="group grid h-6 place-items-center px-0.5"
                    >
                        <span
                            className={`relative block h-1.5 overflow-hidden rounded-full transition-all duration-300 ${
                                i === active ? 'w-8 bg-fi-strong/15' : 'w-1.5 bg-fi-strong/25 group-hover:bg-fi-strong/50'
                            }`}
                        >
                            {i === active && (
                                <span
                                    key={active}
                                    data-testid="slide-progress"
                                    className="fi-progress absolute inset-0 rounded-full bg-fi-accent"
                                    style={{ '--fi-slide-ms': `${SLIDE_MS}ms`, animationPlayState: paused ? 'paused' : 'running' }}
                                    onAnimationEnd={(e) => e.target === e.currentTarget && go(active + 1, 'next')}
                                />
                            )}
                        </span>
                    </button>
                ))}
            </div>
            <span className="ml-2 truncate text-xs text-fi-muted" aria-live="polite">
                {slides[active].label}
            </span>
        </div>
        <div className="flex shrink-0 gap-1.5">
            {[
                [ChevronLeft, 'Previous highlight', active - 1, 'prev'],
                [ChevronRight, 'Next highlight', active + 1, 'next'],
            ].map(([icon, label, target, direction]) => {
                const Icon = icon
                return (
                    <button
                        key={label}
                        type="button"
                        onClick={() => go(target, direction)}
                        aria-label={label}
                        className="grid size-9 place-items-center rounded-lg border border-fi-border bg-fi-surface text-fi-text hover:border-fi-accent/50 hover:text-fi-strong"
                    >
                        <Icon className="size-4" aria-hidden="true" />
                    </button>
                )
            })}
        </div>
    </div>
)

const slideProps = (s, i, count, on) => ({
    role: 'group',
    'aria-roledescription': 'slide',
    'aria-label': `${i + 1} of ${count}: ${s.label}`,
    'aria-hidden': !on,
    inert: !on,
})

const Glow = () => (
    <div className="pointer-events-none absolute -top-24 right-0 size-72 rounded-full bg-fi-accent/15 blur-3xl" aria-hidden="true" />
)

/**
 * Homepage showcase that rotates between the model check, the featured club,
 * the week's biggest matches and the top scorers.
 *
 * The progress fill on the active dot drives the rotation: when its animation
 * ends, the next slide shows. Hovering (or keyboard focus inside) pauses the
 * fill where it is, and leaving resumes it, so no time is lost or restarted.
 */
const HighlightsCarousel = ({ summary, highlights, variant = CAROUSEL_STYLE }) => {
    const [state, setState] = useState({ index: 0, dir: 'next', from: null })
    const [hovered, setHovered] = useState(false)
    const [keyboardFocus, setKeyboardFocus] = useState(false)
    const paused = hovered || keyboardFocus

    const h = highlights.data
    const slides = [
        summary.data?.example && { id: 'model', label: 'Model check', render: () => <ModelCheckSlide ex={summary.data.example} /> },
        h?.featured && { id: 'club', label: 'Featured club', render: () => <FeaturedSlide f={h.featured} /> },
        h?.big_matches?.length > 0 && { id: 'matches', label: 'Big matches', render: () => <BigMatchesSlide items={h.big_matches} /> },
        h?.top_scorers?.length > 0 && { id: 'scorers', label: 'Top scorers', render: () => <ScorersSlide items={h.top_scorers} /> },
    ].filter(Boolean)
    const count = slides.length
    const active = count ? state.index % count : 0
    const { dir } = state

    const go = useCallback(
        (target, direction) =>
            setState((st) => ({ index: ((target % count) + count) % count, dir: direction, from: st.index % count })),
        [count],
    )
    // The card that just left the front (deck) has finished flying off.
    const landed = (e) => e.target === e.currentTarget && setState((st) => ({ ...st, from: null }))

    if (!count) return summary.loading || highlights.loading ? <Skeleton className="h-[480px]" /> : null

    const pauseHandlers = {
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
        onFocus: (e) => setKeyboardFocus(isKeyboardFocus(e.target)),
        onBlur: (e) => !e.currentTarget.contains(e.relatedTarget) && setKeyboardFocus(false),
    }
    const controls = count > 1 && <Controls slides={slides} active={active} paused={paused} go={go} />

    if (variant === 'slide') {
        return (
            <Card className="relative overflow-hidden" role="region" aria-roledescription="carousel" aria-label="Highlights" {...pauseHandlers}>
                <Glow />
                {/* All slides share one grid cell, so the card keeps the tallest slide's height. */}
                <div className="relative grid grid-cols-1">
                    {slides.map((s, i) => {
                        const on = i === active
                        return (
                            <div
                                key={s.id}
                                {...slideProps(s, i, count, on)}
                                className={`col-start-1 row-start-1 flex min-w-0 flex-col gap-5 p-6 sm:p-7 ${on ? `fi-slide-${dir}` : 'invisible opacity-0'}`}
                            >
                                {s.render()}
                            </div>
                        )
                    })}
                </div>
                {controls && <div className="relative border-t border-fi-border/60 px-6 py-3 sm:px-7">{controls}</div>}
            </Card>
        )
    }

    // Deck: every slide is its own card in one grid cell (same height); the two
    // behind the front card peek out below it.
    return (
        <div className="flex min-w-0 flex-col gap-3" role="region" aria-roledescription="carousel" aria-label="Highlights" {...pauseHandlers}>
            <div className="relative isolate grid grid-cols-1 pb-7">
                {slides.map((s, i) => {
                    const on = i === active
                    const pos = (i - active + count) % count
                    const leaving = state.from === i && dir === 'next' && !on
                    const arriving = on && state.from != null && dir === 'prev'
                    const place = DECK_BEHIND[pos] ?? DECK_HIDDEN
                    return (
                        <div
                            key={s.id}
                            {...slideProps(s, i, count, on)}
                            data-deck-pos={pos}
                            onAnimationEnd={landed}
                            style={{ ...place, zIndex: leaving || arriving ? 40 : place.zIndex }}
                            className={`relative col-start-1 row-start-1 min-w-0 origin-bottom overflow-hidden rounded-2xl border bg-fi-surface transition-[transform,opacity,border-color,box-shadow] duration-500 ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none ${
                                on ? 'border-fi-border shadow-[0_24px_60px_-24px_rgba(0,0,0,0.8)]' : 'border-fi-border/70'
                            } ${leaving ? 'fi-deck-out' : ''} ${arriving ? 'fi-deck-in' : ''}`}
                        >
                            <Glow />
                            <div
                                className={`relative flex h-full flex-col gap-5 p-6 transition-opacity duration-300 motion-reduce:transition-none sm:p-7 ${
                                    on || leaving ? 'opacity-100 delay-100' : 'opacity-0'
                                }`}
                            >
                                {s.render()}
                            </div>
                        </div>
                    )
                })}
            </div>
            {controls && <div className="px-1">{controls}</div>}
        </div>
    )
}

export default HighlightsCarousel
