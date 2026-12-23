import React, { useEffect, useRef, useState } from 'react'
import {
    ArrowUpRight,
    BookOpen,
    ChevronLeft,
    ChevronRight,
    Flag,
    Landmark,
    MapPin,
    ScrollText,
    Sparkles,
    Star,
    Trophy,
    Volleyball,
} from 'lucide-react'
import { Card, Flag as NationFlag, Nation, Pill } from '../football/ui'
import { useInView } from '../../hooks/useInView'

/*
 * Football history showcase: an animated milestones timeline, iconic match
 * balls, legendary stadiums and a "further reading" corner. Pictures are
 * Wikimedia Commons files; each links to its file page for credit.
 */

const KIND = {
    rules: { icon: ScrollText, label: 'Rules' },
    match: { icon: Flag, label: 'First match' },
    governance: { icon: Landmark, label: 'Governance' },
    world_cup: { icon: Trophy, label: 'World Cup' },
    player: { icon: Star, label: 'Legend' },
    women: { icon: Sparkles, label: "Women's game" },
}

const Credit = ({ image, className = '' }) =>
    image?.credit_url ? (
        <a
            href={image.credit_url}
            target="_blank"
            rel="noreferrer"
            className={`text-[11px] text-fi-muted underline-offset-2 hover:text-fi-text hover:underline ${className}`}
        >
            Photo: Wikimedia Commons
        </a>
    ) : null

const WikiLink = ({ href, children = 'Read on Wikipedia' }) => (
    <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-xs font-semibold text-fi-link hover:text-fi-accent-light"
    >
        {children} <ArrowUpRight className="size-3.5" aria-hidden="true" />
    </a>
)

const Picture = ({ image, alt, className = '', fallback = Trophy }) => {
    const Fallback = fallback
    return image?.src ? (
        <img src={image.src} alt={alt} loading="lazy" decoding="async" className={`size-full object-cover ${className}`} />
    ) : (
        <div className="grid size-full place-items-center bg-[radial-gradient(circle_at_30%_20%,rgba(169,180,255,0.18),transparent_60%)]">
            <Fallback className="size-10 text-fi-accent/60" aria-hidden="true" />
        </div>
    )
}

/** "Germany 1–0 Argentina" with both flags; or the 1950 note. */
export const FinalScore = ({ final: f }) =>
    f ? (
        <span className="inline-flex flex-wrap items-center gap-x-1.5">
            <Nation name={f.home} />
            <span className="tabular-nums">
                {f.home_goals}–{f.away_goals}
            </span>
            <span className="inline-flex items-center gap-1.5">
                {f.away}
                <NationFlag name={f.away} size="xs" />
            </span>
            {f.on_penalties && <span>(pens)</span>}
        </span>
    ) : (
        'No final: decided by a group stage'
    )

/** Section heading used across the page. */
export const SectionTitle = ({ eyebrow, title, children, ...rest }) => (
    <div className="flex flex-col gap-1" {...rest}>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-fi-accent">{eyebrow}</p>
        <h2 className="font-display text-2xl font-bold text-fi-strong sm:text-3xl">{title}</h2>
        {children && <p className="max-w-2xl text-[15px] text-fi-muted">{children}</p>}
    </div>
)

// -- milestones ---------------------------------------------------------------------

/** 0..1: how far the reader has scrolled through the element (its middle at 55% of the screen). */
function useScrollProgress() {
    const ref = useRef(null)
    const [progress, setProgress] = useState(0)
    useEffect(() => {
        let frame = 0
        const update = () => {
            frame = 0
            const el = ref.current
            if (!el) return
            const rect = el.getBoundingClientRect()
            const p = (window.innerHeight * 0.55 - rect.top) / Math.max(rect.height, 1)
            setProgress(Math.min(1, Math.max(0, p)))
        }
        const onScroll = () => {
            if (!frame) frame = requestAnimationFrame(update)
        }
        update()
        window.addEventListener('scroll', onScroll, { passive: true })
        window.addEventListener('resize', onScroll)
        return () => {
            cancelAnimationFrame(frame)
            window.removeEventListener('scroll', onScroll)
            window.removeEventListener('resize', onScroll)
        }
    }, [])
    return [ref, progress]
}

const Milestone = ({ m, index, tournament }) => {
    const [ref, shown] = useInView('0px 0px -12% 0px')
    const left = index % 2 === 0
    const kind = KIND[m.kind] ?? KIND.world_cup
    const Icon = kind.icon
    // 24px sideways at most: the page's side padding, so a waiting card never widens the page.
    const hidden = `opacity-0 translate-y-8 ${left ? 'motion-safe:@3xl:-translate-x-6' : 'motion-safe:@3xl:translate-x-6'}`

    const card = (
        <article
            className={`group overflow-hidden rounded-2xl border border-fi-border bg-fi-surface shadow-[0_24px_60px_-30px_rgba(0,0,0,0.8)] transition-all duration-700 ease-[cubic-bezier(0.2,0.7,0.2,1)] hover:border-fi-accent/40 motion-reduce:translate-x-0 motion-reduce:translate-y-0 motion-reduce:opacity-100 motion-reduce:transition-none ${
                shown ? 'translate-x-0 translate-y-0 opacity-100' : hidden
            }`}
        >
            <div className="relative aspect-[16/9] overflow-hidden bg-fi-inset">
                <Picture
                    image={m.image}
                    alt={m.title}
                    fallback={Icon}
                    className="transition-transform duration-[1.2s] ease-out group-hover:scale-105"
                />
                <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-fi-surface via-fi-surface/20 to-transparent" />
                <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
                    <Icon className="size-3.5" aria-hidden="true" /> {kind.label}
                </span>
                <span className="absolute bottom-2 left-4 font-display text-5xl leading-none font-bold text-fi-strong/95 drop-shadow-[0_4px_20px_rgba(255,255,255,0.8)] dark:text-white/95 dark:drop-shadow-[0_4px_20px_rgba(0,0,0,0.6)]">
                    {m.year}
                </span>
            </div>
            <div className="flex flex-col gap-3 p-5">
                <h3 className="font-display text-xl font-semibold text-fi-strong">{m.title}</h3>
                <p className="text-[15px] leading-relaxed text-fi-muted">{m.text}</p>
                {tournament && (
                    <div className="flex flex-wrap gap-2">
                        {tournament.champion && (
                            <Pill tone="accent">
                                Champion: <Nation name={tournament.champion} />
                            </Pill>
                        )}
                        <Pill>
                            Final: <FinalScore final={tournament.final} />
                        </Pill>
                        <Pill>
                            {tournament.matches} matches · {tournament.goals_per_match} goals/match
                        </Pill>
                    </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <WikiLink href={m.wiki_url} />
                    <Credit image={m.image} />
                </div>
            </div>
        </article>
    )

    return (
        // Wide layouts interleave the sides: each card after the first pulls up beside the
        // previous one. The row's empty half lets clicks through to the card underneath.
        <li
            ref={ref}
            className={`relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-4 @3xl:pointer-events-none @3xl:grid-cols-[minmax(0,1fr)_4rem_minmax(0,1fr)] @3xl:gap-6 ${
                index > 0 ? '@3xl:-mt-40' : ''
            }`}
        >
            {/* Year marker on the line */}
            <div className="relative flex justify-center @3xl:col-start-2 @3xl:row-start-1">
                <span
                    className={`sticky top-28 mt-6 grid size-10 place-items-center rounded-full border-2 text-[10px] font-bold transition-all duration-500 motion-reduce:transition-none ${
                        shown ? 'scale-100 border-fi-accent bg-fi-bg text-fi-accent-light shadow-[0_0_0_6px_rgba(169,180,255,0.12)]' : 'scale-75 border-fi-border bg-fi-bg text-fi-muted'
                    }`}
                    aria-hidden="true"
                >
                    <Icon className="size-4" />
                </span>
            </div>
            <div className={`min-w-0 @3xl:pointer-events-auto @3xl:row-start-1 ${left ? '@3xl:col-start-1' : '@3xl:col-start-3'}`}>{card}</div>
        </li>
    )
}

/** Milestones from 1863 to today; cards slide in as they are reached and the line fills. */
export const MilestoneTimeline = ({ milestones, tournaments }) => {
    const [ref, progress] = useScrollProgress()
    const byYear = Object.fromEntries((tournaments ?? []).map((t) => [t.year, t]))
    return (
        <section aria-labelledby="milestones" className="flex flex-col gap-8">
            <SectionTitle eyebrow={`${milestones[0].year} – ${milestones.at(-1).year}`} title={<span id="milestones">Milestones</span>} data-tour="history-milestones">
                From the first written laws to the 48-team World Cup. Scroll through the moments that shaped the game.
            </SectionTitle>
            <div ref={ref} className="relative">
                {/* The line, and its fill following the reader */}
                <div className="absolute top-0 bottom-0 left-5 w-0.5 -translate-x-1/2 rounded-full bg-fi-border @3xl:left-1/2" aria-hidden="true">
                    <div
                        className="w-full rounded-full bg-linear-to-b from-fi-accent via-fi-accent to-fi-opp transition-[height] duration-150"
                        style={{ height: `${progress * 100}%` }}
                    />
                </div>
                <ol className="relative flex flex-col gap-10">
                    {milestones.map((m, i) => (
                        <Milestone key={`${m.year}-${m.title}`} m={m} index={i} tournament={m.world_cup_year ? byYear[m.world_cup_year] : null} />
                    ))}
                </ol>
            </div>
        </section>
    )
}

// -- match balls ---------------------------------------------------------------------

/** World Cup match balls in a swipeable strip. */
export const BallStrip = ({ balls }) => {
    const strip = useRef(null)
    const scroll = (dir) => strip.current?.scrollBy({ left: dir * strip.current.clientWidth * 0.8, behavior: 'smooth' })
    return (
        <section aria-labelledby="balls" className="flex flex-col gap-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <SectionTitle eyebrow="1970 – 2026" title={<span id="balls">Iconic match balls</span>} data-tour="history-balls">
                    Every World Cup ball since the Telstar, the one made to be seen on television.
                </SectionTitle>
                <div className="flex gap-1.5">
                    {[
                        [ChevronLeft, 'Scroll balls left', -1],
                        [ChevronRight, 'Scroll balls right', 1],
                    ].map(([icon, label, dir]) => {
                        const Icon = icon
                        return (
                            <button
                                key={label}
                                type="button"
                                onClick={() => scroll(dir)}
                                aria-label={label}
                                className="grid size-10 place-items-center rounded-xl border border-fi-border bg-fi-surface text-fi-text hover:border-fi-accent/50 hover:text-fi-strong"
                            >
                                <Icon className="size-4" aria-hidden="true" />
                            </button>
                        )
                    })}
                </div>
            </div>
            <ol ref={strip} className="no-scrollbar -mx-1 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth px-1 pb-2">
                {balls.map((b) => (
                    <li
                        key={b.year}
                        className="group flex w-56 shrink-0 snap-start flex-col items-center gap-3 rounded-2xl border border-fi-border bg-[radial-gradient(circle_at_50%_0%,rgba(169,180,255,0.14),transparent_70%)] bg-fi-surface p-5 text-center transition-colors hover:border-fi-accent/40"
                    >
                        <div className="relative size-32 overflow-hidden rounded-full border border-white/10 shadow-[0_18px_40px_-12px_rgba(0,0,0,0.9)] transition-transform duration-700 ease-out group-hover:-translate-y-1 group-hover:rotate-[24deg] motion-reduce:transition-none">
                            <Picture image={b.image} alt={`${b.name} match ball`} fallback={Volleyball} />
                        </div>
                        <div>
                            <p className="font-display text-sm font-bold text-fi-accent">{b.year}</p>
                            <p className="font-display text-lg font-semibold text-fi-strong">{b.name}</p>
                        </div>
                        <p className="text-[13px] leading-relaxed text-fi-muted">{b.text}</p>
                        <div className="mt-auto flex flex-col items-center gap-1">
                            <WikiLink href={b.wiki_url}>More</WikiLink>
                            <Credit image={b.image} />
                        </div>
                    </li>
                ))}
            </ol>
        </section>
    )
}

// -- stadiums -----------------------------------------------------------------------

const Stadium = ({ s, index }) => {
    const [ref, shown] = useInView('0px 0px -8% 0px')
    return (
        <li
            ref={ref}
            style={{ transitionDelay: shown ? `${(index % 3) * 90}ms` : '0ms' }}
            className={`group relative aspect-[4/3] overflow-hidden rounded-2xl border border-fi-border bg-fi-inset transition-all duration-700 ease-out motion-reduce:translate-y-0 motion-reduce:opacity-100 motion-reduce:transition-none ${
                shown ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0'
            }`}
        >
            <Picture
                image={s.image}
                alt={s.name}
                fallback={Landmark}
                className="transition-transform duration-[1.4s] ease-out group-hover:scale-110"
            />
            <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/90 via-black/35 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 p-4">
                <p className="flex items-center gap-1.5 text-xs text-white/75">
                    <MapPin className="size-3.5" aria-hidden="true" /> {s.city}
                </p>
                <h3 className="font-display text-lg font-semibold text-white">{s.name}</h3>
                <p className="text-[13px] leading-snug text-white/80">{s.text}</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                    <a href={s.wiki_url} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[#C3CBFF] hover:text-white">
                        Read more ↗
                    </a>
                    <Credit image={s.image} className="text-white/60" />
                </div>
            </div>
        </li>
    )
}

/** Stadiums where World Cup history was made. */
export const StadiumGrid = ({ stadiums }) => (
    <section aria-labelledby="stadiums" className="flex flex-col gap-5">
        <SectionTitle eyebrow="Where it happened" title={<span id="stadiums">Legendary stadiums</span>} />
        <ol className="grid grid-cols-1 gap-4 @xl:grid-cols-2 @6xl:grid-cols-3">
            {stadiums.map((s, i) => (
                <Stadium key={s.name} s={s} index={i} />
            ))}
        </ol>
    </section>
)

// -- further reading --------------------------------------------------------------------

/** The "further reading" corner: top articles on the history of football. */
export const FurtherReading = ({ articles }) => (
    <Card className="flex flex-col gap-4 p-5">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-fi-strong">
            <BookOpen className="size-5 text-fi-accent" aria-hidden="true" /> Further reading
        </h2>
        <ol className="flex flex-col gap-4">
            {articles.map((a, i) => (
                <li key={a.url} className="flex gap-3">
                    <span className="font-display text-sm font-bold text-fi-accent/70">{String(i + 1).padStart(2, '0')}</span>
                    <div className="min-w-0">
                        <a
                            href={a.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-start gap-1 text-sm font-semibold text-fi-strong hover:text-fi-accent-light"
                        >
                            {a.title} <ArrowUpRight className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        </a>
                        {a.extract && <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-fi-muted">{a.extract}</p>}
                    </div>
                </li>
            ))}
        </ol>
        <p className="border-t border-fi-border/60 pt-3 text-[11px] leading-relaxed text-fi-muted">
            Summaries from Wikipedia,{' '}
            <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer" className="underline hover:text-fi-text">
                CC BY-SA 4.0
            </a>
            . Photos from Wikimedia Commons; each links to its author and licence.
        </p>
    </Card>
)
