import React, { useEffect } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { AchievementRow, PhotoReel } from '../components/legends/GoatHero'
import { LegendFlag, LegendPortrait, PhotoCredit, WikiCredit, Fact } from '../components/legends/LegendParts'
import PageTour from '../components/tour/PageTour'
import { Card, EmptyState, ErrorState, Pill, Skeleton } from '../components/football/ui'
import { useApi } from '../hooks/useApi'
import { fetchLegend } from '../services/publicApi'
import { NOT_AVAILABLE, achievementIcon, careerSpan, formatDate, groupAwards, groupHonours, listYears, yearsLabel } from '../utils/legends'
import { usePageTitle } from '../hooks/usePageTitle'

const external = { target: '_blank', rel: 'noreferrer' }
const linkClass = 'underline decoration-fi-muted/50 hover:text-fi-strong'

/** A table cell value, or a dash that reads "Not available". */
const Num = ({ value }) =>
    value == null ? (
        <span title={NOT_AVAILABLE}>
            <span aria-hidden="true">—</span>
            <span className="sr-only">{NOT_AVAILABLE}</span>
        </span>
    ) : (
        value
    )

const Section = ({ id, title, tour, children, className = '' }) => (
    <Card className={`p-5 sm:p-6 ${className}`}>
        <section aria-labelledby={`${id}-title`} id={id} className="scroll-mt-24">
            <h2 id={`${id}-title`} data-tour={tour} className="font-display text-xl font-semibold text-fi-strong">
                {title}
            </h2>
            <div className="mt-4">{children}</div>
        </section>
    </Card>
)

const Muted = ({ children }) => <p className="text-sm text-fi-muted">{children}</p>

const CareerTable = ({ rows, label, kind }) => (
    <div>
        <table className="w-full text-sm">
            <caption className="sr-only">{label}</caption>
            <thead>
                <tr className="border-b border-fi-border text-[11px] uppercase tracking-wider text-fi-muted">
                    <th scope="col" className="w-[84px] py-2 pr-2 text-left font-semibold sm:w-28">Years</th>
                    <th scope="col" className="py-2 pr-3 text-left font-semibold">{kind === 'club' ? 'Club' : 'Team'}</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">{kind === 'club' ? 'Apps' : 'Caps'}</th>
                    <th scope="col" className="py-2 pl-2 text-right font-semibold">Goals</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((r, i) => {
                    const main = kind === 'club' ? r.first_team : r.senior
                    return (
                        <tr key={`${r.name}-${i}`} className={`border-b border-fi-border/50 last:border-0 ${main ? '' : 'text-fi-muted'}`}>
                            <td className="py-2.5 pr-2 align-top whitespace-nowrap tabular-nums">
                                <Num value={yearsLabel(r.start, r.end)} />
                            </td>
                            <td className="py-2.5 pr-2 align-top break-words">
                                <span className={main ? 'font-medium text-fi-strong' : ''}>{r.name}</span>
                                {!main && <span className="block text-xs">{kind === 'club' ? 'youth or reserve side' : 'youth or other side'}</span>}
                            </td>
                            <td className="px-2 py-2.5 text-right align-top tabular-nums">
                                <Num value={r.apps} />
                            </td>
                            <td className="py-2.5 pl-2 text-right align-top tabular-nums">
                                <Num value={r.goals} />
                            </td>
                        </tr>
                    )
                })}
            </tbody>
        </table>
    </div>
)

const LegendDetails = () => {
    const { legendId } = useParams()
    const { hash } = useLocation()
    const { data: legend, error, loading, reload } = useApi(`legend:${legendId}`, (signal) => fetchLegend(legendId, signal))
    usePageTitle(legend?.name)

    // "All achievements" links here with #achievements: scroll there once the page is drawn.
    useEffect(() => {
        if (legend && hash) document.getElementById(hash.slice(1))?.scrollIntoView?.()
    }, [legend, hash])

    const back = (
        <Link to="/legends" className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold text-fi-muted hover:text-fi-strong">
            <ArrowLeft className="size-4" aria-hidden="true" /> All legends
        </Link>
    )

    if (error?.status === 404) {
        return (
            <div className="flex flex-col gap-4">
                {back}
                <EmptyState as="h1" title="Legend not found">There is no legend at this address.</EmptyState>
            </div>
        )
    }
    if (error) {
        return (
            <div className="flex flex-col gap-4">
                {back}
                <ErrorState as="h1" error={error} onRetry={reload} title="Couldn't load this legend" />
            </div>
        )
    }
    if (loading || !legend) {
        return (
            <div className="flex flex-col gap-4">
                {back}
                <Skeleton className="h-[420px]" />
                <Skeleton className="h-64" />
            </div>
        )
    }

    const span = careerSpan(legend.career)
    const honours = groupHonours(legend.honours, legend.nation)
    const awards = groupAwards(legend.awards)
    const nationalTeams = [...(legend.national_teams ?? [])].sort((a, b) => Number(b.senior) - Number(a.senior))

    return (
        <div className="flex flex-col gap-6">
            <PageTour id="legend" ready />
            {back}

            <Card className="overflow-hidden">
                <div className="grid gap-6 p-5 sm:grid-cols-[minmax(180px,240px)_1fr] sm:p-7">
                    <figure className="mx-auto w-full max-w-[240px]">
                        <LegendPortrait name={legend.name} portrait={legend.portrait} eager className="aspect-[4/5] w-full rounded-2xl border border-fi-border" />
                        {legend.portrait && (
                            <figcaption>
                                <PhotoCredit media={legend.portrait} className="mt-2" />
                            </figcaption>
                        )}
                    </figure>
                    <div className="flex min-w-0 flex-col gap-3">
                        {legend.goat && (
                            <Pill tone="accent" className="self-start">
                                GOAT: Greatest Footballer Of All-Time
                            </Pill>
                        )}
                        <h1 className="font-display text-3xl font-bold leading-tight text-fi-strong sm:text-4xl">{legend.name}</h1>
                        {legend.full_name && legend.full_name !== legend.name && <p className="text-fi-muted">{legend.full_name}</p>}
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fi-text">
                            <LegendFlag nation={legend.nation} code={legend.nation_code} />
                            <span>{legend.nation ?? NOT_AVAILABLE}</span>
                            <span aria-hidden="true" className="text-fi-muted">·</span>
                            <span>{legend.position_group ?? NOT_AVAILABLE}</span>
                            <span aria-hidden="true" className="text-fi-muted">·</span>
                            <span className="tabular-nums">{span ? `Senior career ${span}` : `Senior career: ${NOT_AVAILABLE}`}</span>
                        </p>
                        {legend.bio?.en && <p className="mt-1 line-clamp-4 text-[15px] leading-relaxed text-fi-text">{legend.bio.en.text}</p>}
                    </div>
                </div>
            </Card>

            <Section id="personal" title="Personal info">
                <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
                    <Fact label="Full name">{legend.full_name}</Fact>
                    <Fact label="Born">
                        {[formatDate(legend.birth?.date, legend.birth?.year), legend.birth?.place].filter(Boolean).join(', ') || null}
                    </Fact>
                    {legend.death && (
                        <Fact label="Died">{[formatDate(legend.death.date, legend.death.year), legend.death.place].filter(Boolean).join(', ') || null}</Fact>
                    )}
                    <Fact label="Height">{legend.height_cm ? `${legend.height_cm} cm` : null}</Fact>
                    <Fact label="Citizenship">{legend.citizenship?.length ? legend.citizenship.join(', ') : null}</Fact>
                    <Fact label="Position">{legend.positions?.length ? legend.positions.join(', ') : null}</Fact>
                    <Fact label="Nicknames">{legend.nicknames?.length ? legend.nicknames.join(', ') : null}</Fact>
                </dl>
            </Section>

            <Section id="clubs" title="Club career" tour={legend.clubs?.length ? 'legend-clubs' : undefined}>
                <p className="mb-3 text-sm text-fi-text">
                    Senior career: <span className="font-semibold tabular-nums">{span ?? NOT_AVAILABLE}</span>
                </p>
                {legend.clubs?.length ? <CareerTable rows={legend.clubs} label="Clubs" kind="club" /> : <Muted>{NOT_AVAILABLE}</Muted>}
                {legend.comebacks?.length > 0 && (
                    <ul className="mt-4 flex flex-col gap-1.5">
                        {legend.comebacks.map((c) => (
                            <li key={`${c.club}-${c.start}`} className="text-sm text-fi-text">
                                Comeback: {c.club}, {yearsLabel(c.start, c.end, c.end == null)}{' '}
                                <a href={c.source} {...external} className={`text-xs text-fi-muted ${linkClass}`}>
                                    (Wikipedia)
                                </a>
                            </li>
                        ))}
                    </ul>
                )}
                <p className="mt-3 text-xs text-fi-muted">
                    Clubs and appearances from Wikidata; the senior career span from the Wikipedia infobox. — means not available.
                </p>
            </Section>

            <Section id="international" title="International career">
                {nationalTeams.length ? <CareerTable rows={nationalTeams} label="National teams" kind="national" /> : <Muted>{NOT_AVAILABLE}</Muted>}
            </Section>

            <Section id="achievements" title="Achievements" tour={honours.length || awards.length ? 'legend-achievements' : undefined}>
                <h3 className="text-sm font-semibold text-fi-strong">Team honours</h3>
                {honours.length > 0 ? (
                    <>
                        <p className="mt-1 text-xs text-fi-muted">Hand-checked against Wikipedia; every season links to its source.</p>
                        <ul className="mt-3 grid gap-4 md:grid-cols-2">
                            {honours.map((h) => (
                                <li key={`${h.team}|${h.competition}`} className="flex min-w-0 flex-col gap-1.5">
                                    <ul>
                                        <AchievementRow
                                            kind={achievementIcon(h.competition, { honour: true })}
                                            name={h.competition}
                                            count={h.count}
                                            detail={h.team}
                                        />
                                    </ul>
                                    <p className="pl-12 text-xs leading-relaxed text-fi-muted">
                                        {h.items.map((item, i) => (
                                            <React.Fragment key={item.season}>
                                                {i > 0 && ', '}
                                                <a href={item.source} {...external} className={linkClass}>
                                                    {item.season}
                                                </a>
                                            </React.Fragment>
                                        ))}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    </>
                ) : legend.honours_url ? (
                    <p className="mt-1 text-sm text-fi-text">
                        Not listed here. See the{' '}
                        <a href={legend.honours_url} {...external} className={linkClass}>
                            Honours section on Wikipedia
                        </a>
                        .
                    </p>
                ) : (
                    <Muted>{NOT_AVAILABLE}</Muted>
                )}

                <h3 className="mt-6 text-sm font-semibold text-fi-strong">Individual awards</h3>
                {awards.length > 0 ? (
                    <>
                        <ul className="mt-3 grid gap-4 md:grid-cols-2">
                            {awards.map((a) => (
                                <AchievementRow
                                    key={a.name}
                                    kind={achievementIcon(a.name)}
                                    name={a.name}
                                    count={a.count}
                                    detail={listYears(a.years, 12) ?? 'Year not available'}
                                />
                            ))}
                        </ul>
                        <p className="mt-3 text-xs text-fi-muted">
                            From{' '}
                            <a href={awards[0].source} {...external} className={linkClass}>
                                Wikidata
                            </a>{' '}
                            (CC0).
                        </p>
                    </>
                ) : (
                    <Muted>{NOT_AVAILABLE}</Muted>
                )}
            </Section>

            <Section id="bio" title="Biography" tour={legend.bio?.en ? 'legend-bio' : undefined}>
                {legend.bio?.en ? (
                    <>
                        <p className="text-[15px] leading-relaxed text-fi-text">{legend.bio.en.text}</p>
                        <WikiCredit url={legend.bio.en.url} className="mt-2" />
                    </>
                ) : (
                    <Muted>{NOT_AVAILABLE}</Muted>
                )}
                {legend.bio?.bn && (
                    <div className="mt-5 border-t border-fi-border pt-5" lang="bn">
                        <p className="text-[15px] leading-relaxed text-fi-text">{legend.bio.bn.text}</p>
                        <WikiCredit url={legend.bio.bn.url} lang="bn" className="mt-2" />
                    </div>
                )}
            </Section>

            <Section id="photos" title="Photos">
                {legend.photos?.length ? <PhotoReel name={legend.name} photos={legend.photos} /> : <Muted>No freely licensed photos found.</Muted>}
            </Section>

            <Section id="sources" title="Sources">
                <ul className="flex flex-col gap-2 text-sm">
                    {(legend.sources ?? []).map((s) => (
                        <li key={s.url}>
                            <a href={s.url} {...external} className={`text-fi-text ${linkClass}`}>
                                {s.label} <ExternalLink className="inline size-3.5 align-[-2px]" aria-hidden="true" />
                            </a>
                            {s.licence && <span className="ml-2 text-xs text-fi-muted">{s.licence}</span>}
                        </li>
                    ))}
                    <li className="text-xs text-fi-muted">Photos: Wikimedia Commons, credited on each photo.</li>
                </ul>
            </Section>
        </div>
    )
}

export default LegendDetails
