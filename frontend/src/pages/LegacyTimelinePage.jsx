import React from 'react'
import { Trophy } from 'lucide-react'
import Footer from '../components/Footer'
import Navbar from '../components/Navbar'
import GoalsChart from '../components/history/GoalsChart'
import { Card, ErrorState, Pill, Skeleton } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { fetchWorldCups } from '../services/publicApi'

// Curated stories; every number shown with them comes from the dataset.
const ERAS = [
    {
        year: 2026,
        title: 'The 48-team World Cup',
        text: 'The first tournament with 48 teams, spread across three host nations. Spain beat Argentina after extra time in the final for their second title.',
        tags: ['FORMAT CHANGE'],
    },
    {
        year: 2022,
        title: 'A final for the ages',
        text: 'The first World Cup played in November and December. Argentina and France drew 3–3 in the final; Argentina won the shootout.',
        tags: ['DECIDED ON PENALTIES'],
    },
    {
        year: 2010,
        title: 'Spain’s passing game peaks',
        text: 'The first World Cup in Africa. Spain’s possession football brought their first title, won 1–0 against the Netherlands after extra time.',
        tags: ['FIRST TITLE'],
    },
    {
        year: 1998,
        title: 'France at home',
        text: 'The first 32-team World Cup. The hosts won their first title, beating Brazil 3–0 in the final.',
        tags: ['HOST CHAMPIONS'],
    },
    {
        year: 1970,
        title: 'Brazil’s golden team',
        text: 'Brazil won all six of their matches and beat Italy 4–1 in the final, their third title in four tournaments.',
        tags: ['PERFECT RECORD'],
    },
]

const finalText = (f) =>
    f
        ? `${f.home} ${f.home_goals}–${f.away_goals} ${f.away}${f.on_penalties ? ' (pens)' : ''}`
        : 'No final: decided by a group stage'

const FootballHistory = () => {
    const { data, error, loading, reload } = useApi('world-cups', (signal) => fetchWorldCups(signal))
    const byYear = Object.fromEntries((data?.tournaments ?? []).map((t) => [t.year, t]))
    const totals = data?.totals
    const first = data?.tournaments?.[0]?.year
    const last = data?.tournaments?.at(-1)?.year

    return (
        <div className="min-h-screen bg-fi-bg font-body text-fi-text">
            <Navbar />
            <main className="mx-auto flex max-w-[1180px] flex-col gap-10 px-4 py-12 sm:px-8 sm:py-16">
                <header className="max-w-3xl">
                    <Pill tone="accent">Football history</Pill>
                    <h1 className="mt-3 font-display text-4xl font-bold text-white sm:text-5xl">
                        The World Cup{first ? `, ${first}–${last}` : ''}
                    </h1>
                    <p className="mt-3 text-lg leading-relaxed text-fi-muted">
                        Every men&apos;s World Cup in numbers: hosts, champions, finals and how many goals each tournament produced.
                    </p>
                </header>

                {error ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading && !data ? (
                    <>
                        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                            {[0, 1, 2, 3].map((i) => (
                                <Skeleton key={i} className="h-28" />
                            ))}
                        </div>
                        <Skeleton className="h-80" />
                    </>
                ) : (
                    <>
                        <section aria-label="All World Cups in numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                            {[
                                [totals.tournaments, 'tournaments'],
                                [totals.matches.toLocaleString(), 'matches played'],
                                [totals.goals.toLocaleString(), 'goals scored'],
                                [totals.goals_per_match, 'goals per match'],
                            ].map(([v, label]) => (
                                <Card key={label} className="flex flex-col gap-1 p-5">
                                    <p className="font-display text-3xl font-bold text-white">{v}</p>
                                    <p className="text-sm text-fi-muted">{label}</p>
                                </Card>
                            ))}
                        </section>

                        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
                            <Card className="flex min-w-0 flex-col gap-4 p-5 sm:p-6">
                                <div>
                                    <h2 className="font-display text-xl font-semibold text-white">Goals per match at each World Cup</h2>
                                    <p className="text-[13px] text-fi-muted">Hover a bar for the host and champion.</p>
                                </div>
                                <GoalsChart tournaments={data.tournaments} average={totals.goals_per_match} />
                            </Card>
                            <Card className="flex flex-col gap-4 p-5 sm:p-6">
                                <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-white">
                                    <Trophy className="size-5 text-fi-draw" aria-hidden="true" /> Most titles
                                </h2>
                                <ol className="flex flex-col gap-3">
                                    {totals.most_titles.map((t, i) => (
                                        <li key={t.team} className="flex flex-col gap-1.5">
                                            <div className="flex items-baseline justify-between text-sm">
                                                <span className="font-semibold text-white">
                                                    <span className="mr-2 text-fi-muted">{i + 1}</span>
                                                    {t.team}
                                                </span>
                                                <span className="font-semibold tabular-nums text-fi-text">{t.titles}</span>
                                            </div>
                                            <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden="true">
                                                <div
                                                    className="h-full rounded-full bg-fi-accent"
                                                    style={{ width: `${(t.titles / totals.most_titles[0].titles) * 100}%` }}
                                                />
                                            </div>
                                        </li>
                                    ))}
                                </ol>
                                <p className="text-xs text-fi-muted">West Germany and Germany are counted separately.</p>
                            </Card>
                        </div>

                        <section aria-labelledby="eras" className="flex flex-col gap-5">
                            <h2 id="eras" className="font-display text-2xl font-bold text-white sm:text-3xl">
                                Defining tournaments
                            </h2>
                            <ol className="relative flex flex-col gap-5 border-l border-fi-border pl-6 sm:pl-8">
                                {ERAS.map((era) => {
                                    const t = byYear[era.year]
                                    return (
                                        <li key={era.year} className="relative">
                                            <span
                                                className="absolute top-6 -left-[31px] size-3.5 rounded-full border-2 border-fi-accent bg-fi-bg sm:-left-[39px]"
                                                aria-hidden="true"
                                            />
                                            <Card className="flex flex-col gap-3 p-5 sm:p-6">
                                                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                                                    <span className="font-display text-3xl font-bold text-fi-accent-light">{era.year}</span>
                                                    {t && <span className="text-sm text-fi-muted">{t.hosts.join(' · ')}</span>}
                                                </div>
                                                <h3 className="font-display text-xl font-semibold text-white">{era.title}</h3>
                                                <p className="text-[15px] leading-relaxed text-fi-muted">{era.text}</p>
                                                <div className="flex flex-wrap gap-2">
                                                    {era.tags.map((tag) => (
                                                        <Pill key={tag} tone="accent">
                                                            {tag}
                                                        </Pill>
                                                    ))}
                                                    {t && (
                                                        <>
                                                            <Pill>Champion: {t.champion}</Pill>
                                                            <Pill>Final: {finalText(t.final)}</Pill>
                                                            <Pill>
                                                                {t.matches} matches · {t.goals_per_match} goals/match
                                                            </Pill>
                                                        </>
                                                    )}
                                                </div>
                                            </Card>
                                        </li>
                                    )
                                })}
                            </ol>
                        </section>

                        <Card className="overflow-hidden">
                            <h2 className="px-5 pt-5 font-display text-xl font-semibold text-white sm:px-6">Every World Cup</h2>
                            <div className="no-scrollbar mt-3 overflow-x-auto">
                                <table className="w-full min-w-[720px] text-sm">
                                    <thead>
                                        <tr className="border-b border-fi-border text-[11px] uppercase tracking-wider text-fi-muted">
                                            <th className="px-5 py-2.5 text-left font-semibold sm:px-6">Year</th>
                                            <th className="py-2.5 text-left font-semibold">Hosts</th>
                                            <th className="py-2.5 text-left font-semibold">Champion</th>
                                            <th className="py-2.5 text-left font-semibold">Final</th>
                                            <th className="px-5 py-2.5 text-right font-semibold sm:px-6">Goals / match</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {[...data.tournaments].reverse().map((t) => (
                                            <tr key={t.year} className="border-b border-fi-border/50 last:border-0">
                                                <td className="px-5 py-3 font-semibold text-white sm:px-6">{t.year}</td>
                                                <td className="py-3 text-fi-text">{t.hosts.join(', ')}</td>
                                                <td className="py-3 font-semibold text-white">{t.champion}</td>
                                                <td className="py-3 text-fi-muted">{finalText(t.final)}</td>
                                                <td className="px-5 py-3 text-right tabular-nums text-fi-text sm:px-6">{t.goals_per_match}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <p className="px-5 py-4 text-xs text-fi-muted sm:px-6">Source: {data.source}.</p>
                        </Card>
                    </>
                )}
            </main>
            <Footer />
        </div>
    )
}

export default FootballHistory
