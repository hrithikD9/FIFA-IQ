import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, Flame, Trophy, Zap } from 'lucide-react'
import { Card, Flag, Pill, Skeleton } from '../football/ui'
import { useApi } from '../../hooks/useApi'
import { fetchOnThisDay } from '../../services/publicApi'

const monthDay = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const longDate = (d) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

const TAG_STYLE = {
    'World Cup final': { tone: 'draw', icon: Trophy },
    Final: { tone: 'draw', icon: Trophy },
    'First international': { tone: 'accent', icon: Trophy },
    Upset: { tone: 'live', icon: Zap },
    'Goal fest': { tone: 'momentum', icon: Flame },
    Thrashing: { tone: 'momentum', icon: Flame },
}

const Tag = ({ tag }) => {
    const style = TAG_STYLE[tag] ?? { tone: 'accent' }
    const Icon = style.icon
    return (
        <Pill tone={style.tone}>
            {Icon && <Icon className="size-3" aria-hidden="true" />}
            {tag}
        </Pill>
    )
}

const yearsAgo = (m) => (m.years_ago === 1 ? '1 year ago' : `${m.years_ago} years ago`)

/** "Brazil 4–1 South Korea" with the winner in white and the loser dimmed. */
const Scoreline = ({ m, big = false }) => {
    const homeWon = m.home_goals > m.away_goals
    const awayWon = m.away_goals > m.home_goals
    const team = (won) => (won || (!homeWon && !awayWon) ? 'text-fi-strong' : 'text-fi-muted')
    return (
        <p className={`flex flex-wrap items-center gap-x-3 gap-y-1 font-display font-bold ${big ? 'text-2xl sm:text-3xl' : 'text-base'}`}>
            <span className={`inline-flex items-center gap-2 ${team(homeWon)}`}>
                <Flag name={m.home} size={big ? 'lg' : 'sm'} />
                {m.home}
            </span>
            <span className="tabular-nums text-fi-accent-light">
                {m.home_goals}–{m.away_goals}
            </span>
            <span className={`inline-flex items-center gap-2 ${team(awayWon)}`}>
                {m.away}
                <Flag name={m.away} size={big ? 'lg' : 'sm'} />
            </span>
        </p>
    )
}

const Headline = ({ m }) => (
    <div className="relative flex flex-1 flex-col justify-center gap-4 overflow-hidden rounded-2xl border border-fi-accent/25 bg-linear-to-br from-fi-nav to-fi-surface p-6 sm:p-8">
        <span
            className="pointer-events-none absolute -right-3 -bottom-8 font-display text-[9rem] leading-none font-bold text-fi-strong/[0.045] select-none"
            aria-hidden="true"
        >
            {m.year}
        </span>
        <div className="flex flex-wrap items-center gap-2">
            <Pill tone="accent">
                {m.year} · {yearsAgo(m)}
            </Pill>
            {m.tags.map((t) => (
                <Tag key={t} tag={t} />
            ))}
        </div>
        <Scoreline m={m} big />
        <p className="text-sm font-semibold text-fi-muted">
            {m.tournament} · {m.city}
            {m.country && m.country !== m.city ? `, ${m.country}` : ''}
        </p>
        <p className="max-w-2xl text-[15px] leading-relaxed text-fi-text">{m.summary}</p>
        {m.tags.includes('Upset') && m.winner_chance != null && (
            <p className="text-sm text-fi-muted">
                Before kick-off, Elo ratings gave the winners only a{' '}
                <span className="font-semibold text-fi-live">{Math.round(m.winner_chance * 100)}%</span> chance.
            </p>
        )}
    </div>
)

const Row = ({ m }) => (
    <li className="flex flex-col gap-1.5 rounded-xl border border-fi-border/70 bg-fi-inset px-4 py-3">
        <div className="flex items-center justify-between gap-3 text-xs text-fi-muted">
            <span className="font-semibold text-fi-accent-light">{m.year}</span>
            <span className="truncate">{m.tournament}</span>
        </div>
        <Scoreline m={m} />
        {m.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
                {m.tags.map((t) => (
                    <Tag key={t} tag={t} />
                ))}
            </div>
        )}
    </li>
)

/** Memorable international matches played on today's date, with arrows to browse other days. */
const OnThisDay = () => {
    const [offset, setOffset] = useState(0)
    const now = new Date()
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    const md = monthDay(day)
    const { data, error } = useApi(`on-this-day:${md}`, (signal) => fetchOnThisDay(md, signal))

    // Keep the previous day on screen (dimmed) while the next one loads: no jump.
    const [shown, setShown] = useState(null)
    if (data && data !== shown) setShown(data)
    const loading = !data && !error

    if (error && !shown) return null // optional extra: the homepage works without it
    const [first, ...rest] = shown?.matches ?? []

    return (
        <section aria-labelledby="on-this-day" className="flex flex-col gap-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-fi-accent">
                        <CalendarDays className="size-3.5" aria-hidden="true" /> On this day
                    </p>
                    <h2 id="on-this-day" className="font-display text-3xl font-bold text-fi-strong sm:text-4xl">
                        {longDate(day)} in football history
                    </h2>
                    {shown && (
                        <p className="text-fi-muted">
                            {shown.total.toLocaleString()} international matches have been played on this date
                            {shown.first_year ? ` since ${shown.first_year}` : ''}. These are the most memorable.
                        </p>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    {offset !== 0 && (
                        <button
                            type="button"
                            onClick={() => setOffset(0)}
                            className="min-h-10 rounded-xl border border-fi-border bg-fi-surface px-3 text-sm font-semibold text-fi-text hover:border-fi-accent/50"
                        >
                            Today
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setOffset((o) => o - 1)}
                        aria-label="Previous day"
                        className="grid size-10 place-items-center rounded-xl border border-fi-border bg-fi-surface text-fi-text hover:border-fi-accent/50 hover:text-fi-strong"
                    >
                        <ChevronLeft className="size-5" aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        onClick={() => setOffset((o) => o + 1)}
                        aria-label="Next day"
                        className="grid size-10 place-items-center rounded-xl border border-fi-border bg-fi-surface text-fi-text hover:border-fi-accent/50 hover:text-fi-strong"
                    >
                        <ChevronRight className="size-5" aria-hidden="true" />
                    </button>
                </div>
            </div>

            {!shown ? (
                <div className="grid gap-4 @4xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                    <Skeleton className="h-64" />
                    <Skeleton className="h-64" />
                </div>
            ) : (
                <Card
                    key={shown.date}
                    className={`fi-rise grid gap-4 p-4 transition-opacity duration-200 sm:p-5 @4xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] ${
                        loading ? 'opacity-50' : 'opacity-100'
                    }`}
                    aria-busy={loading}
                >
                    {first ? (
                        <>
                            <div className="flex flex-col gap-4">
                                <Headline m={first} />
                                <Link
                                    to="/history"
                                    className="inline-flex items-center gap-1.5 self-start text-sm font-semibold text-fi-link hover:text-fi-accent-light"
                                >
                                    Explore football history <ArrowRight className="size-4" aria-hidden="true" />
                                </Link>
                            </div>
                            <ol className="flex flex-col gap-2.5" aria-label="More matches on this date">
                                {rest.map((m) => (
                                    <Row key={`${m.date}-${m.home}`} m={m} />
                                ))}
                            </ol>
                        </>
                    ) : (
                        <p className="p-4 text-fi-muted">No international matches on record for this date.</p>
                    )}
                </Card>
            )}
            <p className="text-xs text-fi-muted">Source: {shown?.source ?? 'international results 1872–present'}.</p>
        </section>
    )
}

export default OnThisDay
