import React, { useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Search, Star } from 'lucide-react'
import { Alert } from '../auth/Fields'
import { CrestBadge, Nation, Pill, PlayerAvatar, Skeleton } from '../football/ui'
import { useApi } from '../../hooks/useApi'
import { useSquadPhotos } from '../../hooks/usePlayerPhotos'
import { fetchCatalogSquad } from '../../services/teamApi'
import { GROUP_LABELS, MAX_PLAYERS, crestOf } from '../../utils/onboarding'

// Shared by the sign-up wizard (/signup) and profile completion (/welcome).

export const Stepper = ({ steps, step }) => (
    <ol className="flex items-start gap-2" aria-label="Sign-up progress">
        {steps.map((label, i) => {
            const state = i < step ? 'done' : i === step ? 'current' : 'todo'
            return (
                <li key={label} className="flex flex-1 flex-col gap-1.5" aria-current={state === 'current' ? 'step' : undefined}>
                    <span
                        className={`h-1.5 rounded-full ${state === 'todo' ? 'bg-fi-border' : 'bg-linear-to-r from-fi-accent to-fi-opp'}`}
                        aria-hidden="true"
                    />
                    <span className={`text-xs font-medium ${state === 'todo' ? 'text-fi-muted' : 'text-fi-text'}`}>
                        {i + 1}. {label}
                        {state === 'done' && <span className="sr-only"> (completed)</span>}
                    </span>
                </li>
            )
        })}
    </ol>
)

export const SearchBox = ({ value, onChange, placeholder }) => (
    <label className="relative block">
        <span className="sr-only">{placeholder}</span>
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-fi-muted" aria-hidden="true" />
        <input
            type="search"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="min-h-11 w-full rounded-xl border border-fi-border bg-fi-inset pr-3 pl-10 text-sm text-fi-strong placeholder:text-fi-muted focus:border-fi-accent focus:outline-none"
        />
    </label>
)

export const TeamOption = ({ team, selected, onSelect, subtitle }) => (
    <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={() => onSelect(team)}
        className={`flex min-h-16 items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
            selected ? 'border-fi-accent bg-fi-accent/10 ring-1 ring-fi-accent/50' : 'border-fi-border bg-fi-surface hover:border-fi-accent/40'
        }`}
    >
        <CrestBadge team={{ name: team.name, crest: crestOf(team), tla: team.tla }} size="sm" />
        <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-fi-strong">{team.short_name || team.name}</span>
            {subtitle && <span className="block truncate text-xs text-fi-muted">{subtitle}</span>}
        </span>
        {selected && <Check className="size-4 shrink-0 text-fi-accent" aria-hidden="true" />}
    </button>
)

export const ChoiceGrid = ({ label, children }) => (
    <div role="radiogroup" aria-label={label} className="grid max-h-[22rem] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
        {children}
    </div>
)

export const StepNav = ({ onBack, backLabel, children }) => (
    <div className="flex items-center justify-between gap-3 border-t border-fi-border pt-5">
        {onBack ? (
            <button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-2 px-2 text-sm font-semibold text-fi-muted hover:text-fi-strong">
                <ArrowLeft className="size-4" aria-hidden="true" /> {backLabel ?? 'Back'}
            </button>
        ) : (
            <span />
        )}
        {children}
    </div>
)

export const NextButton = ({ disabled, onClick, children = 'Continue' }) => (
    <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-linear-to-r from-fi-accent to-fi-opp px-6 font-display font-bold text-fi-on-accent hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
    >
        {children} <ArrowRight className="size-4" aria-hidden="true" />
    </button>
)

export const ClubStep = ({ catalog, club, setClub, onBack, onNext, nextLabel = 'Continue', backLabel, busy = false }) => {
    const [query, setQuery] = useState('')
    const [league, setLeague] = useState('')
    const clubs = (catalog.data ?? []).filter((t) => t.league !== 'International')
    const featured = clubs[0]
    const leagues = [...new Set(clubs.map((t) => t.league))]
    const q = query.trim().toLowerCase()
    const shown = clubs
        .slice(1)
        .filter((t) => (!league || t.league === league) && (!q || `${t.name} ${t.short_name}`.toLowerCase().includes(q)))

    if (catalog.error) return <Alert>Couldn’t load clubs. {catalog.error.message}</Alert>
    if (!catalog.data) return <Skeleton className="h-96" />

    return (
        <div className="flex flex-col gap-5">
            {featured && (
                <button
                    type="button"
                    onClick={() => setClub(featured)}
                    aria-pressed={club?.id === featured.id}
                    className={`relative flex items-center gap-4 overflow-hidden rounded-2xl border p-5 text-left transition-colors ${
                        club?.id === featured.id ? 'border-fi-accent ring-2 ring-fi-accent/50' : 'border-fi-border hover:border-fi-accent/50'
                    } bg-linear-to-r from-fi-accent/10 to-fi-opp/10`}
                >
                    <CrestBadge team={{ name: featured.name, crest: crestOf(featured) }} size="lg" className="rounded-2xl" />
                    <span className="min-w-0 flex-1">
                        <Pill tone="accent">
                            <Star className="size-3" aria-hidden="true" /> Featured club
                        </Pill>
                        <span className="mt-1.5 block font-display text-xl font-bold text-fi-strong">{featured.name}</span>
                        <span className="block text-sm text-fi-muted">{featured.league} · fixtures, squad and form across FIFA-IQ</span>
                    </span>
                    {club?.id === featured.id && <Check className="size-6 shrink-0 text-fi-accent" aria-hidden="true" />}
                </button>
            )}
            <div className="flex flex-col gap-3">
                <p className="text-sm font-medium text-fi-text">Or choose another club</p>
                <SearchBox value={query} onChange={setQuery} placeholder="Search clubs" />
                <div className="no-scrollbar flex gap-2 overflow-x-auto">
                    {['', ...leagues].map((l) => (
                        <button
                            key={l || 'all'}
                            type="button"
                            aria-pressed={league === l}
                            onClick={() => setLeague(l)}
                            className={`min-h-9 shrink-0 rounded-full border px-3.5 text-sm ${
                                league === l ? 'border-fi-accent/50 bg-fi-nav text-fi-strong' : 'border-fi-border text-fi-muted hover:text-fi-text'
                            }`}
                        >
                            {l || 'All leagues'}
                        </button>
                    ))}
                </div>
                <ChoiceGrid label="Clubs">
                    {shown.map((t) => (
                        <TeamOption key={t.id} team={t} selected={club?.id === t.id} onSelect={setClub} subtitle={t.league} />
                    ))}
                    {!shown.length && <p className="text-sm text-fi-muted">No clubs match your search.</p>}
                </ChoiceGrid>
            </div>
            <StepNav onBack={onBack} backLabel={backLabel}>
                <NextButton disabled={!club || busy} onClick={onNext}>
                    {nextLabel}
                </NextButton>
            </StepNav>
        </div>
    )
}

export const NationalStep = ({ catalog, nation, setNation, onBack, onNext, nextLabel = 'Continue', backLabel, busy = false }) => {
    const [query, setQuery] = useState('')
    const q = query.trim().toLowerCase()
    const nations = (catalog.data ?? []).filter((t) => t.league === 'International' && (!q || t.name.toLowerCase().includes(q)))
    return (
        <div className="flex flex-col gap-4">
            <SearchBox value={query} onChange={setQuery} placeholder="Search national teams" />
            <ChoiceGrid label="National teams">
                {nations.map((t) => (
                    <TeamOption key={t.id} team={t} selected={nation?.id === t.id} onSelect={setNation} />
                ))}
                {!nations.length && <p className="text-sm text-fi-muted">No national teams match your search.</p>}
            </ChoiceGrid>
            <StepNav onBack={onBack} backLabel={backLabel}>
                <NextButton disabled={!nation || busy} onClick={onNext}>
                    {nextLabel}
                </NextButton>
            </StepNav>
        </div>
    )
}

export const PlayersStep = ({ club, players, setPlayers, onBack, onFinish, busy, error, finishLabel, busyLabel = 'Saving…' }) => {
    const squad = useApi(`catalog-squad:${club.id}`, (signal) => fetchCatalogSquad(club.id, { signal }))
    const photos = useSquadPhotos(club.id, Boolean(squad.data?.length))
    const chosen = new Set(players.map((p) => p.id))
    const toggle = (p) =>
        setPlayers(chosen.has(p.id) ? players.filter((x) => x.id !== p.id) : players.length < MAX_PLAYERS ? [...players, p] : players)
    const groups = useMemo(() => {
        const map = new Map()
        ;(squad.data ?? []).forEach((p) => {
            const key = p.position_group ?? 'Other'
            if (!map.has(key)) map.set(key, [])
            map.get(key).push(p)
        })
        return [...map.entries()]
    }, [squad.data])

    return (
        <div className="flex flex-col gap-4">
            {error && <Alert>{error}</Alert>}
            <p className="text-sm text-fi-muted">
                Optional. Get updates when they score or assist. {players.length}/{MAX_PLAYERS} selected.
            </p>
            {squad.error ? (
                <Alert tone="info">Players for {club.name} aren’t available right now. You can follow players later from their profiles.</Alert>
            ) : !squad.data ? (
                <Skeleton className="h-72" />
            ) : (
                <div className="flex max-h-[24rem] flex-col gap-4 overflow-y-auto pr-1">
                    {groups.map(([group, list]) => (
                        <div key={group} className="flex flex-col gap-2">
                            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-fi-muted">{GROUP_LABELS[group] ?? 'Other'}</p>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                {list.map((p) => {
                                    const on = chosen.has(p.id)
                                    return (
                                        <button
                                            key={p.id}
                                            type="button"
                                            aria-pressed={on}
                                            onClick={() => toggle(p)}
                                            disabled={!on && players.length >= MAX_PLAYERS}
                                            className={`flex min-h-14 items-center gap-3 rounded-xl border p-2.5 text-left transition-colors disabled:opacity-40 ${
                                                on ? 'border-fi-accent bg-fi-accent/10' : 'border-fi-border bg-fi-surface hover:border-fi-accent/40'
                                            }`}
                                        >
                                            <PlayerAvatar name={p.name} photoUrl={photos[p.id]} size="sm" />
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-semibold text-fi-strong">{p.name}</span>
                                                {p.nationality && (
                                                    <span className="mt-0.5 block truncate text-xs text-fi-muted">
                                                        <Nation name={p.nationality} />
                                                    </span>
                                                )}
                                            </span>
                                            {on && <Check className="size-4 shrink-0 text-fi-accent" aria-hidden="true" />}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            )}
            <StepNav onBack={onBack}>
                <NextButton disabled={busy} onClick={onFinish}>
                    {busy ? busyLabel : finishLabel}
                </NextButton>
            </StepNav>
        </div>
    )
}
