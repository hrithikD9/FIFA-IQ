import React from 'react'
import { Link } from 'react-router-dom'
import { BrainCircuit, CalendarDays, Target, Users } from 'lucide-react'
import { useApi } from '../../hooks/useApi'
import { fetchModelSummary } from '../../services/publicApi'
import { pct0 } from '../../utils/football'

const POINTS = [
    { icon: CalendarDays, text: 'Fixtures, results and live scores across the top leagues' },
    { icon: Users, text: 'Follow your club, national team and players' },
    { icon: BrainCircuit, text: 'Deep-learning predictions for national-team matches' },
    { icon: Target, text: 'Every prediction graded against the real result' },
]

/** Brand panel with real model numbers (hidden on small screens). */
const BrandPanel = () => {
    const { data } = useApi('model-summary', (signal) => fetchModelSummary(signal))
    const m = data?.evaluation?.metrics?.deep_learning
    return (
        <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-fi-border bg-fi-surface p-10 lg:flex">
            <div className="pointer-events-none absolute -top-24 -left-24 size-96 rounded-full bg-fi-accent/15 blur-3xl" aria-hidden="true" />
            <div className="pointer-events-none absolute -right-24 bottom-0 size-80 rounded-full bg-fi-opp/10 blur-3xl" aria-hidden="true" />
            <Link to="/" className="relative font-display text-2xl font-bold text-fi-accent-light">
                FIFA-IQ
            </Link>
            <div className="relative flex flex-col gap-8">
                <h2 className="font-display text-4xl leading-tight font-bold text-fi-strong">
                    Follow the game.{' '}
                    <span className="bg-linear-to-r from-fi-accent to-fi-opp bg-clip-text text-transparent">Predict what&apos;s next.</span>
                </h2>
                <ul className="flex flex-col gap-4">
                    {POINTS.map((p) => (
                        <li key={p.text} className="flex items-center gap-3 text-[15px] text-fi-text">
                            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-fi-accent/10 text-fi-accent">
                                <p.icon className="size-4.5" aria-hidden="true" />
                            </span>
                            {p.text}
                        </li>
                    ))}
                </ul>
            </div>
            <div className="relative grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-fi-border bg-fi-inset p-4">
                    <p className="font-display text-2xl font-bold text-fi-strong">{m ? pct0(m.accuracy) : '—'}</p>
                    <p className="text-xs text-fi-muted">of 2026 World Cup results called by the model, unseen in training</p>
                </div>
                <div className="rounded-2xl border border-fi-border bg-fi-inset p-4">
                    <p className="font-display text-2xl font-bold text-fi-strong">{data ? data.teams : '—'}</p>
                    <p className="text-xs text-fi-muted">national teams the model can predict</p>
                </div>
            </div>
        </aside>
    )
}

/** Split layout shared by sign-in, sign-up and password pages. */
const AuthLayout = ({ title, subtitle, children, footer, wide = false }) => (
    <div className="grid min-h-dvh grid-cols-1 bg-fi-bg font-body text-fi-text lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <BrandPanel />
        <main className="flex min-w-0 flex-col px-4 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-8">
            <Link to="/" className="font-display text-2xl font-bold text-fi-accent-light lg:hidden">
                FIFA-IQ
            </Link>
            <div className="flex flex-1 items-center justify-center py-8">
                <div className={`flex w-full min-w-0 flex-col gap-7 ${wide ? 'max-w-3xl' : 'max-w-md'}`}>
                    {(title || subtitle) && (
                        <header className="flex flex-col gap-2">
                            {title && <h1 className="font-display text-3xl font-bold text-fi-strong sm:text-4xl">{title}</h1>}
                            {subtitle && <p className="text-[15px] text-fi-muted">{subtitle}</p>}
                        </header>
                    )}
                    {children}
                    {footer && <div className="text-center text-sm text-fi-muted">{footer}</div>}
                </div>
            </div>
        </main>
    </div>
)

export default AuthLayout
