import React from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { Card, Eyebrow, Pill } from '../football/ui'
import { achievementIcon, careerClubs, careerSpan, groupAwards, groupHonours, listYears } from '../../utils/legends'
import { AchievementIcon } from './LegendIcons'
import { ClubCrest, LegendFlag, LegendPortrait, PhotoCredit, WikiCredit } from './LegendParts'

const HONOURS_SHOWN = 6
const AWARDS_SHOWN = 4

/** Achievement row: our own icon, the name, how many and when. */
export const AchievementRow = ({ kind, name, detail, count }) => (
    <li className="flex min-w-0 items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-fi-accent/15 text-fi-accent-light">
            <AchievementIcon kind={kind} className="size-5" />
        </span>
        <span className="min-w-0">
            <span className="block text-sm font-semibold text-fi-strong">
                {name}
                {count > 1 && <span className="ml-1.5 font-display text-fi-accent-light">×{count}</span>}
            </span>
            {detail && <span className="mt-0.5 block text-xs leading-snug text-fi-muted">{detail}</span>}
        </span>
    </li>
)

/** A row of licensed Commons photos, each with its credit. Not rendered without photos. */
export const PhotoReel = ({ name, photos, className = '' }) => {
    if (!photos?.length) return null
    return (
        <section aria-label={`Photos of ${name}`} className={className}>
            <ul className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1" tabIndex={0} aria-label="Photo reel, scroll sideways">
                {photos.map((p) => (
                    <li key={p.url} className="w-44 shrink-0 snap-start sm:w-52">
                        <img
                            src={p.url}
                            alt={p.caption || `Photo of ${name}`}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="aspect-[4/3] w-full rounded-xl border border-fi-border object-cover"
                        />
                        <PhotoCredit media={p} className="mt-1.5" />
                    </li>
                ))}
            </ul>
        </section>
    )
}

/** The GOAT's card at the top of the Legends page. `legend` is his full detail record. */
const GoatHero = ({ legend }) => {
    const span = careerSpan(legend.career)
    const clubs = careerClubs(legend.clubs)
    const senior = (legend.national_teams ?? []).find((t) => t.senior && t.name === legend.nation)
    const honours = groupHonours(legend.honours, legend.nation).slice(0, HONOURS_SHOWN)
    // The card's few award slots go to player-of-the-year (ball) and goalscoring (boot) awards first.
    const rank = { ball: 0, boot: 1, medal: 2 }
    const awards = groupAwards(legend.awards)
        .map((g, i) => ({ ...g, i, kind: achievementIcon(g.name) }))
        .sort((x, y) => rank[x.kind] - rank[y.kind] || x.i - y.i)
        .slice(0, AWARDS_SHOWN)
    const total = (legend.honours?.length ?? 0) + (legend.awards?.length ?? 0)

    return (
        <Card className="overflow-hidden">
            <div className="grid gap-6 p-5 sm:p-7 lg:grid-cols-[minmax(220px,300px)_1fr] lg:gap-8">
                <figure className="mx-auto w-full max-w-[300px]">
                    <LegendPortrait name={legend.name} portrait={legend.portrait} eager className="aspect-[4/5] w-full rounded-2xl border border-fi-border" />
                    {legend.portrait && (
                        <figcaption>
                            <PhotoCredit media={legend.portrait} className="mt-2" />
                        </figcaption>
                    )}
                </figure>

                <div className="flex min-w-0 flex-col gap-5">
                    <div>
                        <Pill tone="accent">GOAT</Pill>
                        <h2 className="mt-3 font-display text-3xl font-bold leading-tight text-fi-strong sm:text-4xl">
                            {legend.full_name ?? legend.name}
                        </h2>
                        <p className="mt-1 font-display text-lg font-semibold text-fi-accent-light sm:text-xl">Greatest Footballer Of All-Time</p>
                        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fi-muted">
                            <LegendFlag nation={legend.nation} code={legend.nation_code} />
                            <span className="text-fi-text">{legend.nation}</span>
                            {legend.position_group && <span aria-hidden="true">·</span>}
                            {legend.position_group && <span>{legend.position_group}</span>}
                            {span && <span aria-hidden="true">·</span>}
                            {span && <span className="tabular-nums">{span}</span>}
                        </p>
                    </div>

                    {legend.bio?.en && (
                        <div>
                            <p className="text-[15px] leading-relaxed text-fi-text">{legend.bio.en.text}</p>
                            <WikiCredit url={legend.bio.en.url} className="mt-2" />
                        </div>
                    )}

                    {(clubs.length > 0 || senior) && (
                        <div className="rounded-2xl border border-fi-border/70 bg-fi-inset p-4">
                            <Eyebrow>Clubs and country</Eyebrow>
                            <ul className="mt-3 flex flex-wrap gap-3" aria-label="Clubs">
                                {clubs.map((c) => (
                                    <ClubCrest key={c.name} club={c} />
                                ))}
                                {senior && (
                                    <li className="flex w-[76px] flex-col items-center gap-1.5 text-center">
                                        <span className="grid size-12 place-items-center rounded-xl border border-fi-border bg-fi-surface">
                                            <LegendFlag nation={legend.nation} code={legend.nation_code} className="h-6 w-9" />
                                        </span>
                                        <span className="text-[11px] leading-tight text-fi-text">{legend.nation}</span>
                                    </li>
                                )}
                            </ul>
                        </div>
                    )}
                </div>
            </div>

            {(honours.length > 0 || awards.length > 0 || legend.photos?.length > 0) && (
                <div className="grid gap-6 border-t border-fi-border p-5 sm:p-7 lg:grid-cols-2">
                    {(honours.length > 0 || awards.length > 0) && (
                        <section aria-labelledby="goat-achievements" className="min-w-0">
                            <h3 id="goat-achievements" className="font-display text-lg font-semibold text-fi-strong">
                                Achievements
                            </h3>
                            <ul className="mt-4 grid gap-4 sm:grid-cols-2">
                                {honours.map((h) => (
                                    <AchievementRow
                                        key={`${h.team}|${h.competition}`}
                                        kind={achievementIcon(h.competition, { honour: true })}
                                        name={h.competition}
                                        count={h.count}
                                        detail={`${h.team}: ${listYears(h.seasons, 4)}`}
                                    />
                                ))}
                                {awards.map((a) => (
                                    <AchievementRow key={a.name} kind={a.kind} name={a.name} count={a.count} detail={listYears(a.years, 4)} />
                                ))}
                            </ul>
                            <Link
                                to={`/legends/${legend.id}#achievements`}
                                className="mt-5 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-fi-accent-light hover:underline"
                            >
                                All {total} achievements, with sources <ArrowRight className="size-4" aria-hidden="true" />
                            </Link>
                        </section>
                    )}
                    {legend.photos?.length > 0 && (
                        <div className="min-w-0">
                            <h3 className="font-display text-lg font-semibold text-fi-strong">Photos</h3>
                            <PhotoReel name={legend.name} photos={legend.photos} className="mt-4" />
                        </div>
                    )}
                </div>
            )}

            <div className="border-t border-fi-border px-5 py-3 sm:px-7">
                <Link to={`/legends/${legend.id}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-fi-strong hover:text-fi-accent-light">
                    Full profile <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
            </div>
        </Card>
    )
}

export default GoatHero
