import React from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CalendarDays } from 'lucide-react'
import FinishedMatch from '../components/home/FinishedMatch'
import HighlightsCarousel from '../components/home/HighlightsCarousel'
import OnThisDay from '../components/home/OnThisDay'
import InTheNews from '../components/news/InTheNews'
import { Card } from '../components/football/ui'
import { useAuth } from '../context/useAuth'
import { useApi } from '../hooks/useApi'
import { fetchHomeHighlights, fetchModelSummary } from '../services/publicApi'
import { pct0 } from '../utils/football'

const STEPS = [
    {
        title: 'Learn from history',
        text: 'Every international result since 1872, turned into Elo ratings, recent form, head-to-head records and venue.',
    },
    {
        title: 'Run the neural network',
        text: 'A multi-layer network, trained with PyTorch on matches up to the 2026 World Cup, outputs three probabilities.',
    },
    {
        title: 'Check it honestly',
        text: 'The model is graded on the World Cup it never saw, against simple baselines, and the scores are published.',
    },
]

const Home = () => {
    const { isAuthenticated, user } = useAuth()
    const summary = useApi('model-summary', (signal) => fetchModelSummary(signal))
    const highlights = useApi('home-highlights', (signal) => fetchHomeHighlights(signal))
    const m = summary.data?.evaluation?.metrics
    const finished = summary.data?.finished_example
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
        // A container: the layout follows the space it gets (wider without the sidebar).
        <div className="@container flex flex-col gap-14">
                {/* overflow-x-clip: the carousel's cards fly off to the left without widening the page. */}
                <section className="grid grid-cols-1 items-center gap-8 overflow-x-clip @4xl:grid-cols-[minmax(0,1fr)_minmax(0,520px)] @6xl:grid-cols-[minmax(0,1fr)_minmax(0,560px)] @6xl:gap-12">
                    <div className="flex flex-col gap-6">
                        <h1 className="font-display text-5xl leading-[1.05] font-bold text-fi-strong sm:text-6xl">
                            Predict international football.{' '}
                            <span className="text-fi-accent">Follow every match.</span>
                        </h1>
                        <p className="max-w-xl text-lg leading-relaxed text-fi-muted">
                            Live scores, fixtures, teams and players, plus a deep-learning model that forecasts national-team
                            matches and is graded against the real results.
                        </p>
                        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                            <Link
                                to={start}
                                className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-fi-accent px-6 font-semibold text-fi-on-accent hover:bg-fi-accent-hover"
                            >
                                {isAuthenticated ? 'Open your dashboard' : 'Get started free'}
                                <ArrowRight className="size-4" aria-hidden="true" />
                            </Link>
                            <Link
                                to={isAuthenticated ? '/predict' : '/login'}
                                className="inline-flex min-h-12 items-center font-semibold text-fi-link underline underline-offset-4 hover:text-fi-accent-light"
                            >
                                {isAuthenticated ? 'Predict a match' : 'Sign in'}
                            </Link>
                        </div>
                    </div>
                    <HighlightsCarousel summary={summary} highlights={highlights} />
                </section>

                {stats && (
                    <section aria-label="The model in numbers" className="grid grid-cols-2 gap-3 @4xl:grid-cols-4">
                        {stats.map(([value, label]) => (
                            <Card key={label} className="flex flex-col gap-1 p-5">
                                <p className="font-display text-3xl font-bold text-fi-strong">{value}</p>
                                <p className="text-sm text-fi-muted">{label}</p>
                            </Card>
                        ))}
                    </section>
                )}

                <OnThisDay />

                {finished && <FinishedMatch match={finished} leagueTo={isAuthenticated ? '/league' : '/signup'} />}

                <InTheNews />

                <section className="grid gap-6 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)] @3xl:gap-10" aria-labelledby="how">
                    <h2 id="how" className="font-display text-3xl font-bold text-fi-strong sm:text-4xl @3xl:pt-4">
                        How the prediction works
                    </h2>
                    <ol className="border-t border-fi-border">
                        {STEPS.map((s) => (
                            <li key={s.title} className="grid gap-1.5 border-b border-fi-border py-5 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)] @3xl:gap-6">
                                <p className="font-display text-lg font-semibold text-fi-strong">{s.title}</p>
                                <p className="leading-relaxed text-fi-muted">{s.text}</p>
                            </li>
                        ))}
                    </ol>
                </section>

                <section className="rounded-3xl border border-fi-border bg-fi-surface px-6 py-12 text-center sm:px-12">
                    <div className="mx-auto flex max-w-xl flex-col items-center gap-4">
                        <CalendarDays className="size-8 text-fi-accent" aria-hidden="true" />
                        <h2 className="font-display text-3xl font-bold text-fi-strong">
                            {isAuthenticated ? 'Pick up where you left off' : 'Follow the next match day with FIFA-IQ'}
                        </h2>
                        <p className="text-fi-muted">
                            {isAuthenticated
                                ? 'Your saved predictions, fixtures and results are waiting on your dashboard.'
                                : 'Free account. Choose your favourite club and national team, then start predicting.'}
                        </p>
                        <Link
                            to={start}
                            className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-fi-accent px-6 font-semibold text-fi-on-accent hover:bg-fi-accent-hover"
                        >
                            {isAuthenticated ? 'Open your dashboard' : 'Create a free account'}
                            <ArrowRight className="size-4" aria-hidden="true" />
                        </Link>
                    </div>
                </section>
        </div>
    )
}

export default Home
