import React, { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowLeftRight, ArrowUp, CircleDot, MonitorPlay, Volleyball } from 'lucide-react'
import { Card, CrestBadge, Inset, PlayerAvatar } from './ui'
import { usePlayerPhotos } from '../../hooks/usePlayerPhotos'
import { playerPath } from '../../utils/football'

/*
 * Scorecard details from GET /football/matches/:id/details: goal scorers, cards,
 * substitutions and lineups. Events carry `side` ('home' | 'away'); own goals are
 * listed under the team that benefited.
 */

const GOALS = new Set(['goal', 'penalty_goal', 'own_goal'])

const minuteText = (m) => (m ? `${m}'` : '')

const KIND_TEXT = {
    goal: 'Goal',
    penalty_goal: 'Penalty goal',
    own_goal: 'Own goal',
    missed_penalty: 'Missed penalty',
    yellow_card: 'Yellow card',
    red_card: 'Red card',
    second_yellow: 'Second yellow',
    substitution: 'Substitution',
}

/** Scorers per side, one entry per player: [{ player, minutes: ["12'", "90+1' (pen)"] }]. */
const scorersBySide = (events = []) => {
    const out = { home: [], away: [] }
    for (const e of events) {
        if (!GOALS.has(e.type) || !e.player) continue
        const list = out[e.side]
        if (!list) continue
        const suffix = e.type === 'penalty_goal' ? ' (pen)' : e.type === 'own_goal' ? ' (OG)' : ''
        const entry = list.find((s) => s.player === e.player && s.ownGoal === (e.type === 'own_goal'))
        const minute = `${minuteText(e.minute)}${suffix}`
        if (entry) entry.minutes.push(minute)
        else list.push({ player: e.player, ownGoal: e.type === 'own_goal', minutes: [minute] })
    }
    return out
}

/** Card shapes and icons for each event type. */
export const EventIcon = ({ type, className = '' }) => {
    if (type === 'yellow_card' || type === 'red_card') {
        return (
            <span
                className={`inline-block h-3.5 w-2.5 shrink-0 rounded-[2px] ${type === 'yellow_card' ? 'bg-[#FACC15]' : 'bg-[#EF4444]'} ${className}`}
                aria-hidden="true"
            />
        )
    }
    if (type === 'second_yellow') {
        return (
            <span className={`relative inline-block h-3.5 w-3.5 shrink-0 ${className}`} aria-hidden="true">
                <span className="absolute left-0 top-0 h-3 w-2 rounded-[2px] bg-[#FACC15]" />
                <span className="absolute bottom-0 right-0 h-3 w-2 rounded-[2px] bg-[#EF4444]" />
            </span>
        )
    }
    const icons = {
        goal: [Volleyball, 'text-fi-win'],
        penalty_goal: [Volleyball, 'text-fi-win'],
        own_goal: [Volleyball, 'text-fi-loss'],
        missed_penalty: [Volleyball, 'text-fi-muted opacity-60'],
        substitution: [ArrowLeftRight, 'text-fi-accent'],
        var: [MonitorPlay, 'text-fi-momentum'],
    }
    const [Icon, tone] = icons[type] ?? [CircleDot, 'text-fi-muted']
    return <Icon className={`size-4 shrink-0 ${tone} ${className}`} aria-hidden="true" />
}

/** Goal scorers under the score in the scorecard hero. */
export const HeroScorers = ({ events }) => {
    const scorers = scorersBySide(events)
    if (!scorers.home.length && !scorers.away.length) return null
    const column = (list, side) => (
        <ul className={`flex min-w-0 flex-1 flex-col gap-1 ${side === 'away' ? 'items-end text-right' : 'items-start'}`}>
            {list.map((s) => (
                <li key={`${s.player}-${s.ownGoal}`} className="text-sm text-fi-text">
                    <span className="font-medium">{s.player}</span>{' '}
                    <span className="tabular-nums text-fi-muted">{s.minutes.join(', ')}</span>
                </li>
            ))}
        </ul>
    )
    return (
        <div className="flex items-start gap-4 border-t border-fi-border/60 pt-5" aria-label="Goal scorers">
            {column(scorers.home, 'home')}
            <Volleyball className="mt-0.5 size-4 shrink-0 text-fi-muted" aria-hidden="true" />
            {column(scorers.away, 'away')}
        </div>
    )
}

const EventText = ({ e, side }) => {
    const align = side === 'home' ? 'items-end text-right' : 'items-start text-left'
    if (e.type === 'substitution') {
        return (
            <div className={`flex min-w-0 flex-col ${align}`}>
                <span className="flex max-w-full items-center gap-1 text-sm font-medium text-fi-strong">
                    <ArrowUp className="size-3.5 shrink-0 text-fi-win" aria-label="On" />
                    <span className="max-sm:break-words sm:truncate">{e.player_in ?? 'Unknown'}</span>
                </span>
                <span className="flex max-w-full items-center gap-1 text-xs text-fi-muted">
                    <ArrowDown className="size-3.5 shrink-0 text-fi-loss" aria-label="Off" />
                    <span className="max-sm:break-words sm:truncate">{e.player ?? 'Unknown'}</span>
                </span>
            </div>
        )
    }
    const secondary =
        e.type === 'goal' || e.type === 'penalty_goal'
            ? [e.type === 'penalty_goal' && 'Penalty', e.assist && `Assist: ${e.assist}`].filter(Boolean).join(' · ') || 'Goal'
            : KIND_TEXT[e.type] ?? e.label
    return (
        <div className={`flex min-w-0 flex-col ${align}`}>
            <span className={`max-w-full text-sm font-medium max-sm:break-words sm:truncate ${e.type === 'missed_penalty' ? 'text-fi-muted' : 'text-fi-strong'}`}>
                {e.player ?? e.label}
            </span>
            {secondary && <span className="max-w-full text-xs text-fi-muted max-sm:break-words sm:truncate">{secondary}</span>}
        </div>
    )
}

const Divider = ({ children }) => (
    <li className="flex items-center gap-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-fi-muted">
        <span className="h-px flex-1 bg-fi-border" />
        {children}
        <span className="h-px flex-1 bg-fi-border" />
    </li>
)

/** Running score after each goal, keyed by event index. */
const runningScores = (events) => {
    const score = { home: 0, away: 0 }
    const out = {}
    events.forEach((e, i) => {
        if (GOALS.has(e.type) && score[e.side] != null) {
            score[e.side] += 1
            out[i] = `${score.home}–${score.away}`
        }
    })
    return out
}

/** Every event in time order: home team on the left, away team on the right. */
export const MatchTimeline = ({ events, match }) => {
    const running = useMemo(() => runningScores(events), [events])
    const ht = match.score?.half_time
    const rows = []
    let secondHalf = false
    let extraTime = false
    events.forEach((e, i) => {
        if (!secondHalf && e.order >= 46 && e.order < 999) {
            secondHalf = true
            rows.push(
                <Divider key="ht">Half-time{ht?.home != null ? ` · ${ht.home}–${ht.away}` : ''}</Divider>,
            )
        }
        if (!extraTime && e.order >= 91 && e.order < 999) {
            extraTime = true
            rows.push(<Divider key="et">Extra time</Divider>)
        }
        const content = (
            <div className={`flex min-w-0 items-center gap-2.5 ${e.side === 'home' ? 'flex-row-reverse' : ''}`}>
                <EventIcon type={e.type} />
                <EventText e={e} side={e.side} />
                {running[i] && (
                    <span className="shrink-0 rounded-md bg-fi-win/10 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-fi-win max-sm:hidden">
                        {running[i]}
                    </span>
                )}
            </div>
        )
        rows.push(
            <li
                key={`${i}-${e.minute}-${e.type}`}
                className="grid grid-cols-[minmax(0,1fr)_3.25rem_minmax(0,1fr)] items-center gap-2 rounded-lg py-1.5 hover:bg-fi-strong/[0.02]"
            >
                <div className="flex min-w-0 justify-end">{e.side === 'home' && content}</div>
                <span className="flex flex-col items-center gap-1 justify-self-center">
                    <span className="rounded-full border border-fi-border bg-fi-inset px-2 py-0.5 text-xs font-semibold tabular-nums text-fi-text">
                        {minuteText(e.minute)}
                    </span>
                    {/* Phones: the running score sits under the minute, leaving the sides room for names. */}
                    {running[i] && (
                        <span className="rounded-md bg-fi-win/10 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-fi-win sm:hidden">{running[i]}</span>
                    )}
                </span>
                <div className="flex min-w-0 justify-start">{e.side === 'away' && content}</div>
            </li>,
        )
    })

    const finished = match.status === 'finished'
    return (
        <Card className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-end justify-between gap-3" data-tour="match-timeline">
                <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-fi-muted">Timeline</p>
                    <h2 className="mt-1 font-display text-xl font-semibold text-fi-strong">Match events</h2>
                </div>
                <div className="flex items-center gap-2 text-xs font-semibold text-fi-muted">
                    <span className="flex max-w-28 items-center gap-1.5 truncate">
                        <CrestBadge team={match.home_team} size="xs" /> {match.home_team?.short_name}
                    </span>
                    <span>vs</span>
                    <span className="flex max-w-28 items-center gap-1.5 truncate">
                        <CrestBadge team={match.away_team} size="xs" /> {match.away_team?.short_name}
                    </span>
                </div>
            </div>
            {events.length === 0 ? (
                <p className="text-sm text-fi-muted">No goals, cards or substitutions recorded yet.</p>
            ) : (
                <ol className="flex flex-col" aria-label="Match events in time order">
                    <Divider>Kick-off</Divider>
                    {rows}
                    {finished && (
                        <Divider>
                            Full time
                            {match.score?.home != null ? ` · ${match.score.home}–${match.score.away}` : ''}
                        </Divider>
                    )}
                </ol>
            )}
        </Card>
    )
}

// -- lineups -------------------------------------------------------------------

/** Per-player marks from the events: goals, cards, and when they came on or went off. */
const playerMarks = (events) => {
    const byId = new Map()
    const mark = (id, fn) => {
        if (id == null) return
        const m = byId.get(id) ?? { goals: 0, ownGoals: 0, card: null, on: null, off: null }
        fn(m)
        byId.set(id, m)
    }
    for (const e of events) {
        if (e.type === 'goal' || e.type === 'penalty_goal') mark(e.player_id, (m) => (m.goals += 1))
        else if (e.type === 'own_goal') mark(e.player_id, (m) => (m.ownGoals += 1))
        else if (e.type === 'yellow_card') mark(e.player_id, (m) => (m.card = m.card ?? 'yellow_card'))
        else if (e.type === 'red_card' || e.type === 'second_yellow') mark(e.player_id, (m) => (m.card = e.type))
        else if (e.type === 'substitution') {
            mark(e.player_id, (m) => (m.off = e.minute))
            mark(e.player_in_id, (m) => (m.on = e.minute))
        }
    }
    return byId
}

const shortName = (name = '') => {
    if (name.length <= 12) return name
    const parts = name.split(' ')
    return parts[parts.length - 1]
}

const Marks = ({ m }) => {
    if (!m) return null
    return (
        <span className="flex items-center gap-0.5">
            {Array.from({ length: m.goals }, (_, i) => (
                <Volleyball key={`g${i}`} className="size-3 text-fi-win" aria-label="Goal" />
            ))}
            {Array.from({ length: m.ownGoals }, (_, i) => (
                <Volleyball key={`o${i}`} className="size-3 text-fi-loss" aria-label="Own goal" />
            ))}
            {m.card && <EventIcon type={m.card} className="scale-75" />}
        </span>
    )
}

/** A lineup name, linked to the player's page when the backend matched them to a squad player. */
const PlayerName = ({ p, teamId, className, children }) =>
    p.player_id ? (
        <Link to={playerPath(p.player_id, teamId)} className={`${className} hover:text-fi-accent-light hover:underline`}>
            {children}
        </Link>
    ) : (
        <span className={className}>{children}</span>
    )

const PitchPlayer = ({ p, m, side, photo, teamId }) => {
    const shirt = side === 'home' ? 'bg-fi-accent text-fi-on-accent' : 'bg-fi-opp-dark text-white'
    return (
        <li className="flex w-16 min-w-0 flex-col items-center gap-1 sm:w-20" title={p.name}>
            {photo ? (
                <span className="relative">
                    <PlayerAvatar
                        name={p.name}
                        photoUrl={photo}
                        size="xs"
                        className={`shadow-md ring-2 sm:size-10 ${side === 'home' ? 'ring-fi-accent' : 'ring-fi-opp-dark'}`}
                    />
                    {p.number != null && (
                        <span className={`absolute -top-1 -left-2 grid min-w-4 place-items-center rounded-full px-1 text-[9px] font-bold tabular-nums shadow ${shirt}`}>
                            {p.number}
                        </span>
                    )}
                    {m?.off && <OffBadge minute={m.off} />}
                </span>
            ) : (
                <span
                    className={`relative flex size-8 items-center justify-center rounded-full text-xs font-bold tabular-nums shadow-md ring-2 ring-black/20 sm:size-9 ${shirt}`}
                >
                    {p.number ?? ''}
                    {m?.off && <OffBadge minute={m.off} />}
                </span>
            )}
            <span className="flex max-w-full items-center gap-1">
                <PlayerName p={p} teamId={teamId} className="truncate text-[11px] font-medium text-white">
                    {shortName(p.name)}
                </PlayerName>
                <Marks m={m} />
            </span>
        </li>
    )
}

const OffBadge = ({ minute }) => (
    <span className="absolute -right-2 -bottom-1 flex items-center rounded-full bg-fi-bg/90 px-1 text-[9px] font-semibold text-fi-loss">
        <ArrowDown className="size-2.5" aria-label="Off at" />
        {minute}
    </span>
)

const Half = ({ team, side, marks, photos, teamId }) => {
    // Rows run goalkeeper -> forwards. Home plays upwards from the bottom goal.
    const rows = side === 'home' ? [...team.starting].reverse() : team.starting
    return (
        <div className="flex flex-1 flex-col justify-around gap-3 py-3">
            {rows.map((row, i) => (
                <ul key={i} className="flex justify-around px-1">
                    {row.map((p) => (
                        <PitchPlayer
                            key={p.id ?? p.name}
                            p={p}
                            m={marks.get(p.id)}
                            side={side}
                            photo={p.player_id ? photos[p.player_id] : null}
                            teamId={teamId}
                        />
                    ))}
                </ul>
            ))}
        </div>
    )
}

const TeamHeader = ({ team, lineup }) => (
    <div className="flex items-center justify-between gap-3 px-1">
        <span className="flex min-w-0 items-center gap-2 font-semibold text-fi-strong">
            <CrestBadge team={team} size="xs" />
            <span className="truncate">{team?.name}</span>
        </span>
        {lineup?.formation && (
            <span className="shrink-0 rounded-full bg-fi-strong/[0.06] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fi-text">
                {lineup.formation}
            </span>
        )}
    </div>
)

const Bench = ({ team, lineup, marks, photos }) => (
    <div className="min-w-0 flex-1">
        <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-fi-muted">
            <CrestBadge team={team} size="xs" /> <span className="truncate">{team?.short_name} bench</span>
        </p>
        {lineup?.substitutes?.length ? (
            <ul className="flex flex-col gap-1">
                {lineup.substitutes.map((p) => {
                    const m = marks.get(p.id)
                    return (
                        <li key={p.id ?? p.name} className={`flex items-center gap-2 text-sm ${m?.on ? 'text-fi-strong' : 'text-fi-muted'}`}>
                            <span className="w-6 shrink-0 text-right text-xs tabular-nums text-fi-muted">{p.number}</span>
                            <PlayerAvatar name={p.name} photoUrl={p.player_id ? photos[p.player_id] : null} size="xs" />
                            <PlayerName p={p} teamId={team?.id} className="min-w-0 truncate">
                                {p.name}
                            </PlayerName>
                            <Marks m={m} />
                            {m?.on && (
                                <span className="ml-auto flex shrink-0 items-center text-xs font-semibold tabular-nums text-fi-win">
                                    <ArrowUp className="size-3" aria-label="On at" />
                                    {m.on}&apos;
                                </span>
                            )}
                        </li>
                    )
                })}
            </ul>
        ) : (
            <p className="text-sm text-fi-muted">Not listed.</p>
        )}
    </div>
)

/** Lineup players matched to football-data players, for the photo lookup (starters first). */
const lineupPlayers = (lineups, match) =>
    ['home', 'away'].flatMap((side) => {
        const team = lineups?.[side]
        const teamName = match?.[`${side}_team`]?.name
        return [...(team?.starting ?? []).flat(), ...(team?.substitutes ?? [])]
            .filter((p) => p.player_id)
            .map((p) => ({ id: p.player_id, name: p.name, team: teamName, nationality: p.nationality, date_of_birth: p.date_of_birth }))
    })

/** Starting XIs on a pitch (away team at the top) with both benches below. */
export const Lineups = ({ lineups, events, match }) => {
    const marks = useMemo(() => playerMarks(events ?? []), [events])
    const { home, away } = lineups
    const photos = usePlayerPhotos(lineupPlayers(lineups, match))
    return (
        <Card className="flex flex-col gap-4 p-5 sm:p-6">
            <div data-tour="match-lineups">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-fi-muted">Starting XI</p>
                <h2 className="mt-1 font-display text-xl font-semibold text-fi-strong">Lineups</h2>
            </div>

            <TeamHeader team={match.away_team} lineup={away} />
            <div
                className="relative flex min-h-[520px] flex-col overflow-hidden rounded-xl border border-white/10 bg-[linear-gradient(180deg,#14301f_0%,#173a25_50%,#14301f_100%)]"
                aria-label="Pitch with both starting line-ups"
            >
                {/* Pitch markings */}
                <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-white/15" aria-hidden="true" />
                <span className="pointer-events-none absolute left-1/2 top-1/2 size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/15" aria-hidden="true" />
                <span className="pointer-events-none absolute left-1/2 top-0 h-14 w-2/5 -translate-x-1/2 border-x border-b border-white/15" aria-hidden="true" />
                <span className="pointer-events-none absolute bottom-0 left-1/2 h-14 w-2/5 -translate-x-1/2 border-x border-t border-white/15" aria-hidden="true" />
                {away ? <Half team={away} side="away" marks={marks} photos={photos} teamId={match.away_team?.id} /> : <p className="flex-1 p-6 text-center text-sm text-white/60">Line-up not listed.</p>}
                {home ? <Half team={home} side="home" marks={marks} photos={photos} teamId={match.home_team?.id} /> : <p className="flex-1 p-6 text-center text-sm text-white/60">Line-up not listed.</p>}
            </div>
            <TeamHeader team={match.home_team} lineup={home} />

            <Inset className="flex flex-col gap-5 p-4 sm:flex-row">
                <Bench team={match.home_team} lineup={home} marks={marks} photos={photos} />
                <Bench team={match.away_team} lineup={away} marks={marks} photos={photos} />
            </Inset>
        </Card>
    )
}

const REASONS = {
    not_covered: 'Goal scorers, cards and line-ups aren’t available for this competition on the free data tier.',
    not_found: 'Goal scorers, cards and line-ups for this match aren’t available yet.',
    daily_limit: 'Goal scorers, cards and line-ups have reached today’s free-tier request limit. Matches opened before stay available; try again tomorrow.',
    unavailable: 'Goal scorers, cards and line-ups are temporarily unavailable. Try again in a few minutes.',
}

/** Why there are no match events (nothing for not_started / not_configured). */
export const DetailsNotice = ({ reason }) => {
    const text = REASONS[reason]
    if (!text) return null
    return (
        <Card className="flex gap-3 p-5">
            <Volleyball className="mt-0.5 size-4 shrink-0 text-fi-muted" aria-hidden="true" />
            <p className="text-[13px] leading-relaxed text-fi-muted">{text}</p>
        </Card>
    )
}
