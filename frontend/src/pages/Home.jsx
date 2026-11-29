import React from 'react'
import { Link } from 'react-router-dom'
import {
    ArrowRight,
    BrainCircuit,
    CalendarDays,
    CheckCircle2,
    Database,
    Gauge,
    Radio,
    Shirt,
    Sparkles,
    Target,
} from 'lucide-react'
import Footer from '../components/Footer'
import Navbar from '../components/Navbar'
import ProbabilitySplit from '../components/football/ProbabilitySplit'
import { Card, CrestBadge, Inset, Pill, Skeleton } from '../components/football/ui'
import { useAuth } from '../context/useAuth'
import { useApi } from '../hooks/useApi'
import { fetchModelSummary } from '../services/publicApi'
import { pct0 } from '../utils/football'

const FEATURES = [
    {
        icon: Radio,
        title: 'Live scores and fixtures',
        text: 'Every match day across the top European leagues, the Champions League and international tournaments, in your time zone.',
        to: '/fixtures',
    },
    {
        icon: Shirt,
        title: 'Teams and players',
        text: 'Squads, league tables, form and top scorers, with player profiles and photos. FC Barcelona is the featured club.',
        to: '/teams',
    },
    {
        icon: BrainCircuit,
        title: 'Deep-learning predictions',
        text: 'Home win, draw and away win probabilities for national-team matches, with the reasons behind each forecast.',
        to: '/predict',
    },
    {
        icon: Target,
        title: 'Graded against reality',
        text: 'Saved predictions are scored against real results, and the model is tested on matches it never saw in training.',
        to: '/predict',
    },
]

const STEPS = [
    {
        icon: Database,
        title: 'Learn from history',
        text: 'Every international result since 1872, turned into Elo ratings, recent form, head-to-head records and venue.',
    },
    {
        icon: BrainCircuit,
        title: 'Run the neural network',
        text: 'A multi-layer network, trained with PyTorch on matches up to the 2026 World Cup, outputs three probabilities.',
    },
    {
        icon: Gauge,
        title: 'Check it honestly',
        text: 'The model is graded on the World Cup it never saw, against simple baselines, and the scores are published.',
    },
]

const Showcase = ({ query }) => {
    if (query.loading && !query.data) return <Skeleton className="h-96" />
    const ex = query.data?.example
    if (!ex) return null
    const p = ex.prediction
    const pick = p.home >= p.away && p.home >= p.draw ? 'home' : p.away >= p.draw ? 'away' : 'draw'
    const actual = ex.result.home > ex.result.away ? 'home' : ex.result.home < ex.result.away ? 'away' : 'draw'
    const pickName = pick === 'home' ? ex.home_team : pick === 'away' ? ex.away_team : 'Draw'
    const date = new Date(`${ex.date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

    return (
        <Card className="relative overflow-hidden">
            <div className="pointer-events-none absolute -top-24 right-0 size-72 rounded-full bg-fi-accent/15 blur-3xl" aria-hidden="true" />
            <div className="relative flex flex-col gap-5 p-6 sm:p-7">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <Pill tone="accent">
                        <Sparkles className="size-3.5" aria-hidden="true" /> Model check
                    </Pill>
                    <span className="text-xs text-fi-muted">
                        {ex.title} · {date}
                    </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                    {[ex.home_team, ex.away_team].map((team, i) => (
                        <div key={team} className={`flex min-w-0 flex-1 flex-col items-center gap-2 text-center ${i ? '' : ''}`}>
                            <CrestBadge team={{ name: team, crest: ex.flags?.[team] }} size="lg" className="rounded-2xl" />
                            <span className="truncate font-display text-lg font-bold text-white">{team}</span>
                        </div>
                    ))}
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                    {[
                        [pct0(p.home), ex.home_team, 'text-fi-accent-light'],
                        [pct0(p.draw), 'Draw', 'text-fi-text'],
                        [pct0(p.away), ex.away_team, 'text-fi-opp'],
                    ].map(([v, label, tone]) => (
                        <Inset key={label} className="px-2 py-3">
                            <p className={`font-display text-2xl font-bold ${tone}`}>{v}</p>
                            <p className="truncate text-xs text-fi-muted">{label}</p>
                        </Inset>
                    ))}
                </div>
                <ProbabilitySplit home={p.home} draw={p.draw} away={p.away} homeLabel={ex.home_team} awayLabel={ex.away_team} compact />
                <Inset className="flex items-center gap-3 p-4">
                    <CheckCircle2
                        className={`size-5 shrink-0 ${pick === actual ? 'text-fi-win' : 'text-fi-muted'}`}
                        aria-hidden="true"
                    />
                    <p className="text-sm text-fi-text">
                        Model pick before kick-off: <span className="font-semibold text-white">{pickName}</span>. Final score:{' '}
                        <span className="font-semibold text-white">
                            {ex.home_team} {ex.result.home}–{ex.result.away} {ex.away_team}
                        </span>
                        .
                    </p>
                </Inset>
                <p className="text-xs text-fi-muted">
                    Predicted using only matches played before the final. Elo {ex.factors.elo_home} vs {ex.factors.elo_away}; form{' '}
                    {ex.factors.ppg_home.toFixed(1)} vs {ex.factors.ppg_away.toFixed(1)} points per game.
                </p>
            </div>
        </Card>
    )
}

const Home = () => {
    const { isAuthenticated, user } = useAuth()
    const summary = useApi('model-summary', (signal) => fetchModelSummary(signal))
    const m = summary.data?.evaluation?.metrics
    const start = isAuthenticated ? (user?.isAdmin ? '/admin' : '/dashboard') : '/signup'

    const stats = m
        ? [
              [pct0(m.deep_learning.accuracy), 'of 2026 World Cup results called, on matches the model never saw'],
              [m.deep_learning.brier.toFixed(3), `Brier score (lower is better; guessing scores ${m.uniform.brier.toFixed(3)})`],
              [summary.data.teams, 'national teams the model can predict'],
              [`${Math.floor(summary.data.evaluation.dataset_matches / 1000)}k+`, 'international matches of history'],
          ]
        : null

    return (
        <div className="min-h-screen bg-fi-bg font-body text-fi-text">
            <Navbar />
            <main className="mx-auto flex max-w-[1180px] flex-col gap-20 px-4 py-12 sm:px-8 sm:py-16">
                <section className="grid items-center gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
                    <div className="flex flex-col gap-6">
                        <Pill tone="accent" className="self-start">
                            <BrainCircuit className="size-3.5" aria-hidden="true" /> Football intelligence
                        </Pill>
                        <h1 className="font-display text-5xl leading-[1.05] font-bold text-white sm:text-6xl">
                            Predict international football.{' '}
                            <span className="bg-linear-to-r from-fi-accent to-fi-opp bg-clip-text text-transparent">Follow every match.</span>
                        </h1>
                        <p className="max-w-xl text-lg leading-relaxed text-fi-muted">
                            Live scores, fixtures, teams and players, plus a deep-learning model that forecasts national-team
                            matches and is graded against the real results.
                        </p>
                        <div className="flex flex-wrap gap-3">
                            <Link
                                to={start}
                                className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-linear-to-r from-fi-accent to-fi-opp px-6 font-semibold text-[#11152A] shadow-[0_12px_40px_-12px_rgba(169,180,255,0.7)] hover:brightness-110"
                            >
                                {isAuthenticated ? 'Open your dashboard' : 'Get started free'}
                                <ArrowRight className="size-4" aria-hidden="true" />
                            </Link>
                            <Link
                                to={isAuthenticated ? '/predict' : '/login'}
                                className="inline-flex min-h-12 items-center rounded-xl border border-fi-border bg-fi-surface px-6 font-semibold text-white hover:border-fi-accent/50"
                            >
                                {isAuthenticated ? 'Predict a match' : 'Sign in'}
                            </Link>
                        </div>
                    </div>
                    <Showcase query={summary} />
                </section>

                {stats && (
                    <section aria-label="The model in numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        {stats.map(([value, label]) => (
                            <Card key={label} className="flex flex-col gap-1 p-5">
                                <p className="font-display text-3xl font-bold text-white">{value}</p>
                                <p className="text-sm text-fi-muted">{label}</p>
                            </Card>
                        ))}
                    </section>
                )}

                <section className="flex flex-col gap-6" aria-labelledby="features">
                    <div className="max-w-2xl">
                        <h2 id="features" className="font-display text-3xl font-bold text-white sm:text-4xl">
                            Everything on one pitch
                        </h2>
                        <p className="mt-2 text-fi-muted">Real data from football-data.org, with nothing invented to fill the gaps.</p>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        {FEATURES.map((f) => (
                            <Link
                                key={f.title}
                                to={isAuthenticated ? f.to : '/signup'}
                                className="group flex gap-4 rounded-2xl border border-fi-border bg-fi-surface p-6 transition-colors hover:border-fi-accent/40"
                            >
                                <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-fi-accent/10 text-fi-accent">
                                    <f.icon className="size-6" aria-hidden="true" />
                                </span>
                                <span className="flex flex-col gap-1.5">
                                    <span className="font-display text-lg font-semibold text-white">{f.title}</span>
                                    <span className="text-sm leading-relaxed text-fi-muted">{f.text}</span>
                                </span>
                            </Link>
                        ))}
                    </div>
                </section>

                <section className="flex flex-col gap-6" aria-labelledby="how">
                    <h2 id="how" className="font-display text-3xl font-bold text-white sm:text-4xl">
                        How the prediction works
                    </h2>
                    <ol className="grid gap-4 md:grid-cols-3">
                        {STEPS.map((s, i) => (
                            <li key={s.title} className="relative flex flex-col gap-3 rounded-2xl border border-fi-border bg-fi-surface p-6">
                                <span className="font-display text-sm font-bold text-fi-accent">0{i + 1}</span>
                                <s.icon className="size-6 text-fi-accent-light" aria-hidden="true" />
                                <p className="font-display text-lg font-semibold text-white">{s.title}</p>
                                <p className="text-sm leading-relaxed text-fi-muted">{s.text}</p>
                            </li>
                        ))}
                    </ol>
                </section>

                <section className="relative overflow-hidden rounded-3xl border border-fi-border bg-fi-surface px-6 py-12 text-center sm:px-12">
                    <div
                        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(169,180,255,0.14),transparent_65%)]"
                        aria-hidden="true"
                    />
                    <div className="relative mx-auto flex max-w-xl flex-col items-center gap-4">
                        <CalendarDays className="size-8 text-fi-accent" aria-hidden="true" />
                        <h2 className="font-display text-3xl font-bold text-white">
                            {isAuthenticated ? 'Pick up where you left off' : 'Follow the next match day with FIFA-IQ'}
                        </h2>
                        <p className="text-fi-muted">
                            {isAuthenticated
                                ? 'Your saved predictions, fixtures and results are waiting on your dashboard.'
                                : 'Free account. Choose your favourite club and national team, then start predicting.'}
                        </p>
                        <Link
                            to={start}
                            className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-fi-accent px-6 font-semibold text-[#11152A] hover:bg-fi-accent-light"
                        >
                            {isAuthenticated ? 'Open your dashboard' : 'Create a free account'}
                            <ArrowRight className="size-4" aria-hidden="true" />
                        </Link>
                    </div>
                </section>
            </main>
            <Footer />
        </div>
    )
}

export default Home
