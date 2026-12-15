import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeftRight, Info, Pencil, X } from 'lucide-react'
import PlayerSearch from './PlayerSearch'
import { POSITION_LABEL, compareProfile, leader, metrics } from './compareProfiles'
import { CrestBadge, Nation, PlayerAvatar, Skeleton } from '../football/ui'
import { useApi } from '../../hooks/useApi'
import { fetchPlayer } from '../../services/footballApi'
import { playerPath } from '../../utils/football'

const SIDES = {
    a: { bar: 'bg-fi-accent', text: 'text-fi-accent-light', ring: 'ring-fi-accent/60', label: 'Player 1' },
    b: { bar: 'bg-fi-opp', text: 'text-fi-opp', ring: 'ring-fi-opp/60', label: 'Player 2' },
}

function usePlayer(pick) {
    const key = pick ? `player:${pick.id}:${pick.teamId ?? ''}` : null
    return useApi(key, (signal) => fetchPlayer(pick.id, signal, pick.teamId))
}

/** One side's player: photo, name, position, club, and a button to change them. */
const Slot = ({ side, pick, query, editing, onEdit, onPick, onCancel, suggestions, other }) => {
    const s = SIDES[side]
    const player = query.data?.player
    const team = player?.current_team ?? player?.national_team
    const photo = player?.profile?.photo_url ?? pick?.photo_url ?? null
    const position = POSITION_LABEL[player?.position_group ?? pick?.position_group]
    const choices = suggestions.filter((x) => x.id !== other?.id && x.id !== pick?.id).slice(0, 6)

    if (editing || !pick) {
        return (
            <div className="flex min-w-0 flex-1 flex-col gap-3 rounded-2xl border border-dashed border-fi-border p-4">
                <div className="flex items-center justify-between gap-2">
                    <p className={`text-xs font-bold uppercase tracking-[0.12em] ${s.text}`}>{s.label}</p>
                    {pick && (
                        <button type="button" onClick={onCancel} aria-label="Cancel" className="text-fi-muted hover:text-fi-strong">
                            <X className="size-4" aria-hidden="true" />
                        </button>
                    )}
                </div>
                <PlayerSearch size="sm" autoFocus={Boolean(pick)} placeholder="Search a player…" onSelect={onPick} />
                {choices.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                        {choices.map((c) => (
                            <button
                                key={c.id}
                                type="button"
                                onClick={() => onPick(c)}
                                className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-fi-border bg-fi-inset px-2.5 text-xs font-semibold text-fi-text hover:border-fi-accent/50 hover:text-fi-strong"
                            >
                                {c.name}
                                {c.followed && <span className="text-[10px] font-bold uppercase text-fi-accent">Following</span>}
                            </button>
                        ))}
                    </div>
                )}
            </div>
        )
    }

    return (
        <div className={`flex min-w-0 flex-1 items-center gap-3 ${side === 'b' ? 'flex-row-reverse text-right' : ''}`}>
            <PlayerAvatar name={pick.name} photoUrl={photo} size="md" className={`ring-2 ${s.ring}`} />
            <div className="min-w-0 flex-1">
                <Link to={playerPath(pick.id, pick.teamId)} className="block truncate font-display text-lg font-bold text-fi-strong hover:text-fi-accent-light">
                    {player?.name ?? pick.name}
                </Link>
                {position && <p className={`text-xs font-semibold ${s.text}`}>{position}</p>}
                <div className={`mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fi-muted ${side === 'b' ? 'justify-end' : ''}`}>
                    {team && (
                        <span className="inline-flex items-center gap-1.5">
                            <CrestBadge team={team} size="xs" /> {team.short_name}
                        </span>
                    )}
                    {player?.nationality && <Nation name={player.nationality} />}
                </div>
            </div>
            <button
                type="button"
                onClick={onEdit}
                aria-label={`Change ${s.label.toLowerCase()}`}
                title="Change player"
                className="grid size-9 shrink-0 place-items-center rounded-lg border border-fi-border text-fi-muted hover:border-fi-accent/50 hover:text-fi-strong"
            >
                <Pencil className="size-3.5" aria-hidden="true" />
            </button>
        </div>
    )
}

/** One stat: both values, with bars growing out from the middle. */
const StatRow = ({ row, a, b }) => {
    const format = row.format ?? ((v) => v)
    const show = (v) => (v == null ? '—' : format(v))
    const max = Math.max(a ?? 0, b ?? 0)
    const pct = (v) => (max && v ? `${(v / max) * 100}%` : '0%')
    const lead = leader(row, a, b)
    return (
        <div className="flex flex-col gap-1.5" data-testid="stat-row">
            <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className={`w-14 font-display text-lg font-bold tabular-nums ${lead === 'a' ? 'text-fi-strong' : 'text-fi-muted'}`}>{show(a)}</span>
                <span className="flex flex-col items-center text-center">
                    <span className="text-xs font-semibold uppercase tracking-widest text-fi-muted">
                        {row.club && <span className="mr-1.5 rounded bg-fi-strong/[0.07] px-1 py-px text-[9px] tracking-wider text-fi-text">Club</span>}
                        {row.label}
                    </span>
                    {(row.hint || row.lower) && (
                        <span className="text-[10px] text-fi-muted/80">{row.lower ? 'Lower is better' : row.hint}</span>
                    )}
                </span>
                <span className={`w-14 text-right font-display text-lg font-bold tabular-nums ${lead === 'b' ? 'text-fi-strong' : 'text-fi-muted'}`}>{show(b)}</span>
            </div>
            <div className="grid grid-cols-2 gap-1" aria-hidden="true">
                <div className="flex h-2.5 justify-end overflow-hidden rounded-l-full bg-fi-strong/5">
                    <div
                        className={`h-full rounded-l-full transition-[width] duration-700 ease-out ${SIDES.a.bar} ${lead === 'b' ? 'opacity-45' : ''}`}
                        style={{ width: pct(a) }}
                    />
                </div>
                <div className="flex h-2.5 overflow-hidden rounded-r-full bg-fi-strong/5">
                    <div
                        className={`h-full rounded-r-full transition-[width] duration-700 ease-out ${SIDES.b.bar} ${lead === 'a' ? 'opacity-45' : ''}`}
                        style={{ width: pct(b) }}
                    />
                </div>
            </div>
        </div>
    )
}

/** Where each player's numbers come from. */
const sourceText = (data) => {
    const comps = (data.season_stats ?? []).map((s) => s.competition?.name).filter(Boolean)
    const own = comps.length ? `Goals and assists from ${comps.join(' · ')}` : 'Not in this season’s scorer tables'
    const record = data.club_record
    return record ? `${own}. Club record: ${record.competition?.name}, ${record.played} matches.` : `${own}.`
}

/**
 * Compare two players' current season. The numbers depend on their positions
 * (see compareProfiles). `suggestions` ([{ id, name, teamId, position_group?, followed? }])
 * fill the first two slots and appear as quick picks.
 */
const PlayerCompare = ({ suggestions = [] }) => {
    const [picks, setPicks] = useState({ a: null, b: null })
    const [editing, setEditing] = useState(null)
    const a = picks.a ?? suggestions[0] ?? null
    const b = picks.b ?? suggestions.find((s) => s.id !== a?.id) ?? null
    const qa = usePlayer(a)
    const qb = usePlayer(b)

    const pick = (side) => (p) => {
        const ref = {
            id: p.id,
            name: p.name,
            teamId: p.teamId ?? p.club?.id ?? null,
            photo_url: p.photo_url ?? null,
            position_group: p.position_group ?? null,
        }
        const current = { a, b }
        const otherSide = side === 'a' ? 'b' : 'a'
        const next = { ...current, [side]: ref }
        if (current[otherSide]?.id === ref.id) next[otherSide] = current[side] // picked the other player: swap
        setPicks(next)
        setEditing(null)
    }
    const swap = () => setPicks({ a: b, b: a })

    const ready = a && b && qa.data && qb.data
    const profile = ready ? compareProfile(qa.data.player?.position_group, qb.data.player?.position_group) : null
    const ma = metrics(qa.data)
    const mb = metrics(qb.data)
    const rows = profile ? profile.rows.filter((r) => ma[r.key] != null || mb[r.key] != null) : []

    return (
        <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                {['a', 'b'].map((side, i) => (
                    <React.Fragment key={side}>
                        {i === 1 && (
                            <span className="flex items-center justify-center gap-2 self-center">
                                <span className="text-sm font-bold text-fi-muted">vs</span>
                                {a && b && (
                                    <button
                                        type="button"
                                        onClick={swap}
                                        aria-label="Swap players"
                                        title="Swap sides"
                                        className="grid size-8 place-items-center rounded-lg border border-fi-border text-fi-muted hover:border-fi-accent/50 hover:text-fi-strong"
                                    >
                                        <ArrowLeftRight className="size-3.5" aria-hidden="true" />
                                    </button>
                                )}
                            </span>
                        )}
                        <Slot
                            side={side}
                            pick={side === 'a' ? a : b}
                            other={side === 'a' ? b : a}
                            query={side === 'a' ? qa : qb}
                            editing={editing === side}
                            onEdit={() => setEditing(side)}
                            onCancel={() => setEditing(null)}
                            onPick={pick(side)}
                            suggestions={suggestions}
                        />
                    </React.Fragment>
                ))}
            </div>

            {a && b && (qa.error || qb.error) ? (
                <p className="text-sm text-fi-muted">Couldn’t load one of the players right now. Please try again shortly.</p>
            ) : !ready ? (
                a && b && <Skeleton className="h-64" />
            ) : (
                <section className="flex flex-col gap-4" aria-label={`${a.name} compared with ${b.name}`}>
                    <div className="flex items-start gap-2.5 rounded-xl bg-fi-inset px-3.5 py-2.5">
                        <Info className="mt-0.5 size-4 shrink-0 text-fi-accent" aria-hidden="true" />
                        <p className="text-[13px] leading-relaxed text-fi-text">
                            <span className="font-semibold text-fi-strong">{profile.title}.</span> {profile.note}
                        </p>
                    </div>
                    {rows.length ? (
                        rows.map((r) => <StatRow key={r.key} row={r} a={ma[r.key]} b={mb[r.key]} />)
                    ) : (
                        <p className="text-sm text-fi-muted">No season numbers are available for these two players yet.</p>
                    )}
                    <div className="grid gap-2 border-t border-fi-border/60 pt-3 text-xs text-fi-muted sm:grid-cols-2">
                        {[
                            [qa.data, 'a'],
                            [qb.data, 'b'],
                        ].map(([d, side]) => (
                            <p key={side} className={side === 'b' ? 'sm:text-right' : ''}>
                                <span className={`font-semibold ${SIDES[side].text}`}>{d.player.name}:</span> {sourceText(d)}
                            </p>
                        ))}
                    </div>
                </section>
            )}
        </div>
    )
}

export default PlayerCompare
