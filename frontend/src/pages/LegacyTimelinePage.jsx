import React from 'react'
import { Trophy } from 'lucide-react'
import GoalsChart from '../components/history/GoalsChart'
import {
    BallStrip,
    FinalScore,
    FurtherReading,
    MilestoneTimeline,
    SectionTitle,
    StadiumGrid,
} from '../components/history/HistoryShowcase'
import PageTour from '../components/tour/PageTour'
import { Card, ErrorState, Nation, Pill, Skeleton } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { fetchHistoryShowcase, fetchWorldCups } from '../services/publicApi'

const Hero = ({ image, first, last }) => (
    <header className="relative isolate overflow-hidden rounded-3xl border border-fi-border bg-fi-surface">
        {image?.src && (
            <img
                src={image.src}
                alt=""
                className="fi-hero-pan absolute inset-0 -z-10 size-full object-cover opacity-45"
                decoding="async"
            />
        )}
        <div className="absolute inset-0 -z-10 bg-linear-to-r from-fi-bg via-fi-bg/85 to-fi-bg/30" aria-hidden="true" />
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_left,rgba(169,180,255,0.18),transparent_55%)]" aria-hidden="true" />
        <div className="flex max-w-3xl flex-col gap-4 px-6 py-12 sm:px-10 sm:py-16">
            <Pill tone="accent" className="self-start">
                Football history
            </Pill>
            <h1 className="font-display text-4xl leading-[1.05] font-bold text-fi-strong sm:text-6xl">
                From a London tavern to a{' '}
                <span className="bg-linear-to-r from-fi-accent to-fi-opp bg-clip-text text-transparent">48-team World Cup</span>
            </h1>
            <p className="max-w-2xl text-lg leading-relaxed text-fi-muted">
                The milestones, balls and stadiums of the world&apos;s game, and every men&apos;s World Cup
                {first ? ` from ${first} to ${last}` : ''} in numbers.
            </p>
        </div>
        {image?.credit_url && (
            <a
                href={image.credit_url}
                target="_blank"
                rel="noreferrer"
                className="absolute right-4 bottom-3 text-[11px] text-fi-strong/50 hover:text-fi-strong/80"
            >
                Photo: Estadio Centenario, Wikimedia Commons
            </a>
        )}
    </header>
)

const MostTitles = ({ totals }) => (
    <Card className="flex flex-col gap-4 p-5">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-fi-strong">
            <Trophy className="size-5 text-fi-draw" aria-hidden="true" /> Most titles
        </h2>
        <ol className="flex flex-col gap-3">
            {totals.most_titles.map((t, i) => (
                <li key={t.team} className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between text-sm">
                        <span className="inline-flex items-center gap-2 font-semibold text-fi-strong">
                            <span className="w-3 text-fi-muted">{i + 1}</span>
                            <Nation name={t.team} size="sm" className="gap-2" />
                        </span>
                        <span className="font-semibold tabular-nums text-fi-text">{t.titles}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-fi-strong/[0.06]" aria-hidden="true">
                        <div className="h-full rounded-full bg-fi-accent" style={{ width: `${(t.titles / totals.most_titles[0].titles) * 100}%` }} />
                    </div>
                </li>
            ))}
        </ol>
        <p className="text-xs text-fi-muted">West Germany and Germany are counted separately.</p>
    </Card>
)

const EveryWorldCup = ({ data }) => (
    <Card className="overflow-hidden">
        <h2 data-tour="history-table" className="px-5 pt-5 font-display text-xl font-semibold text-fi-strong sm:px-6">Every World Cup</h2>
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
                            <td className="px-5 py-3 font-semibold text-fi-strong sm:px-6">{t.year}</td>
                            <td className="py-3 text-fi-text">
                                <span className="flex flex-wrap gap-x-3 gap-y-1">
                                    {t.hosts.map((h) => (
                                        <Nation key={h} name={h} />
                                    ))}
                                </span>
                            </td>
                            <td className="py-3 font-semibold text-fi-strong">
                                <Nation name={t.champion} size="sm" className="gap-2" />
                            </td>
                            <td className="py-3 text-fi-muted">
                                <FinalScore final={t.final} />
                            </td>
                            <td className="px-5 py-3 text-right tabular-nums text-fi-text sm:px-6">{t.goals_per_match}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
        <p className="px-5 py-4 text-xs text-fi-muted sm:px-6">Source: {data.source}.</p>
    </Card>
)

const FootballHistory = () => {
    const { data, error, loading, reload } = useApi('world-cups', (signal) => fetchWorldCups(signal))
    const showcase = useApi('history-showcase', (signal) => fetchHistoryShowcase(signal))
    const sc = showcase.data
    const totals = data?.totals
    const first = data?.tournaments?.[0]?.year
    const last = data?.tournaments?.at(-1)?.year
    const heroImage = sc?.stadiums?.find((s) => s.name === 'Estadio Centenario')?.image

    return (
        // A container: the layout follows the space it gets (wider without the sidebar).
        <div className="@container flex flex-col gap-10">
            <PageTour id="history" ready={Boolean(data) && !showcase.loading} />
            <Hero image={heroImage} first={first} last={last} />

            {error ? (
                <ErrorState error={error} onRetry={reload} />
            ) : loading && !data ? (
                <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
                    {[0, 1, 2, 3].map((i) => (
                        <Skeleton key={i} className="h-28" />
                    ))}
                </div>
            ) : (
                <section aria-label="All World Cups in numbers" className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
                    {[
                        [totals.tournaments, 'World Cups'],
                        [totals.matches.toLocaleString(), 'matches played'],
                        [totals.goals.toLocaleString(), 'goals scored'],
                        [totals.goals_per_match, 'goals per match'],
                    ].map(([v, label]) => (
                        <Card key={label} className="flex flex-col gap-1 p-5">
                            <p className="font-display text-3xl font-bold text-fi-strong">{v}</p>
                            <p className="text-sm text-fi-muted">{label}</p>
                        </Card>
                    ))}
                </section>
            )}

            {/* Main story, with a reading corner on the right on wide layouts. */}
            <div className="grid grid-cols-1 gap-10 @5xl:grid-cols-[minmax(0,1fr)_300px] @5xl:gap-8">
                <div className="flex min-w-0 flex-col gap-14">
                    {data && (
                        <Card className="flex min-w-0 flex-col gap-4 p-5 sm:p-6">
                            <SectionTitle eyebrow="In numbers" title="Goals per match at each World Cup" data-tour="history-goals">
                                Hover a bar for the host and champion.
                            </SectionTitle>
                            <GoalsChart tournaments={data.tournaments} average={totals.goals_per_match} />
                        </Card>
                    )}

                    {showcase.loading && !sc && <Skeleton className="h-[600px]" />}
                    {sc && <MilestoneTimeline milestones={sc.milestones} tournaments={data?.tournaments} />}
                    {sc && <BallStrip balls={sc.balls} />}
                    {sc && <StadiumGrid stadiums={sc.stadiums} />}
                    {data && <EveryWorldCup data={data} />}
                </div>

                <aside className="flex flex-col gap-6 @5xl:sticky @5xl:top-24 @5xl:self-start">
                    {sc && <FurtherReading articles={sc.articles} />}
                    {totals && <MostTitles totals={totals} />}
                </aside>
            </div>
        </div>
    )
}

export default FootballHistory
