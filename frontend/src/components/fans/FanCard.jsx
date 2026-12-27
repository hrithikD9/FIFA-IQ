import React, { useEffect, useRef, useState } from 'react'
import { Heart, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useApi } from '../../hooks/useApi'
import { useClub, useTeam } from '../../hooks/useClub'
import { fetchAuthorCard, fetchFanCard, fetchMessageAuthorCard } from '../../services/fansApi'
import { clubTheme } from '../../utils/clubTheme'
import { commentError, textLang } from '../../utils/comments'
import { pct0 } from '../../utils/football'
import HideProfile from '../admin/HideProfile'
import LocalTime from '../admin/LocalTime'
import { Button, CrestBadge, Eyebrow, Inset, Pill, PlayerAvatar, Skeleton } from '../football/ui'
import { cardTint } from './cardTint'

const BADGES = { admin: 'Admin', moderator: 'Moderator' }

/** "2026-03" -> "March 2026" */
const monthOf = (month) => {
    const [y, m] = month.split('-').map(Number)
    return new Date(y, m - 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
}

const Fact = ({ label, value, note }) => (
    <Inset className="flex min-w-0 flex-col gap-0.5 p-3">
        <dt className="text-xs text-fi-muted">{label}</dt>
        <dd className="font-display text-xl font-bold break-words text-fi-strong tabular-nums">
            {value}
            {note && <span className="block font-body text-xs font-normal text-fi-muted">{note}</span>}
        </dd>
    </Inset>
)

const Team = ({ team, crest, className }) => (
    <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-fi-text">
        <CrestBadge team={{ name: team.name, tla: team.tla, crest }} size="xs" className={className} />
        <span className="min-w-0 break-words">{team.name}</span>
    </span>
)

const Section = ({ title, children }) => (
    <section className="flex flex-col gap-2" aria-label={title}>
        <Eyebrow aria-hidden="true">{title}</Eyebrow>
        {children}
    </section>
)

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** This season. Nothing at all for people who don't show it: it doesn't say why. */
const League = ({ league: l }) => (
    <Section title="Fan vs AI League, this season">
        <dl className="grid grid-cols-2 gap-2">
            <Fact label="Rank" value={l.rank ? `#${l.rank}` : '–'} note={l.rank ? null : 'Not ranked yet'} />
            <Fact label="Points" value={l.points} />
            <Fact label="Accuracy" value={l.accuracy == null ? '–' : pct0(l.accuracy)} note={l.graded ? `${l.correct} of ${plural(l.graded, 'pick')}` : 'No graded picks yet'} />
            <Fact label="Beat the AI" value={plural(l.beat_ai.times, 'time')} note={`in ${plural(l.beat_ai.matches, 'match', 'matches')}`} />
        </dl>
    </Section>
)

const Comment = ({ comment: c, onOpen }) => (
    <Link to={c.link} onClick={onOpen} className="group block rounded-xl border border-fi-border/70 bg-fi-inset p-3 hover:border-fi-accent/50 focus-visible:outline-2 focus-visible:outline-fi-accent-light">
        <span lang={textLang(c.body)} className="line-clamp-3 text-sm leading-relaxed break-words whitespace-pre-line text-fi-text">
            {c.body}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fi-muted">
            <span className="font-semibold text-fi-link group-hover:text-fi-accent-light">{c.match ?? 'Open the match'} →</span>
            <LocalTime iso={c.created_at} />
            {c.like_count > 0 && (
                <span className="inline-flex items-center gap-1">
                    <Heart className="size-3" aria-hidden="true" /> {c.like_count} <span className="sr-only">{c.like_count === 1 ? 'like' : 'likes'}</span>
                </span>
            )}
        </span>
    </Link>
)

const Comments = ({ comments: c, onOpen }) => (
    <>
        <Section title="Comments">
            <dl className="grid grid-cols-2 gap-2">
                <Fact label="Comments" value={c.total} />
                <Fact label="Likes received" value={c.likes} />
            </dl>
            {c.total === 0 && <p className="text-sm text-fi-muted">No comments yet.</p>}
        </Section>
        {c.top && (
            <Section title="Most liked comment">
                <Comment comment={c.top} onOpen={onOpen} />
            </Section>
        )}
        {c.latest.length > 0 && (
            <Section title="Latest comments">
                <ul className="flex flex-col gap-2">
                    {c.latest.map((l) => (
                        <li key={l.link}>
                            <Comment comment={l} onOpen={onOpen} />
                        </li>
                    ))}
                </ul>
            </Section>
        )}
    </>
)

const BONE = 'border-0! bg-fi-muted/30! motion-reduce:animate-none' // the usual placeholder is the card's own colour

const Loading = ({ header }) => (
    <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading the fan card…</span>
        {header && (
            <div className="flex items-center gap-4">
                <Skeleton className={`size-20 shrink-0 rounded-full! ${BONE}`} />
                <Skeleton className={`h-12 flex-1 ${BONE}`} />
            </div>
        )}
        <Skeleton className={`h-36 ${BONE}`} />
        <Skeleton className={`h-28 ${BONE}`} />
    </div>
)

/**
 * Someone's fan card, in a box over the page: of the author of a `comment` or a Community `message` (or of the person in its n-th `mention`), or of a leaderboard `row`. It loads when it is
 * opened; until then it shows the name, photo and club that the page shows. The browser's own modal dialog: Escape
 * closes it, the keyboard stays inside and goes back to the name. `onProfileChanged` runs after a moderator hid or
 * showed the profile.
 */
const FanCard = ({ comment, message: chatMessage, row, onClose, onProfileChanged }) => {
    const dialog = useRef(null)
    const closeButton = useRef(null)
    const [message, setMessage] = useState('') // for screen readers
    const written = comment ?? chatMessage
    const { data: fan, error, loading, reload } = useApi(`fan-card-${comment ? comment.id : chatMessage ? `message-${chatMessage.id}-${chatMessage.mention ?? 0}` : row.public_id}`, (signal) =>
        comment ? fetchAuthorCard(comment.id, signal) : chatMessage ? fetchMessageAuthorCard(chatMessage.id, chatMessage.mention, signal) : fetchFanCard(row.public_id, signal),
    )
    const onPage = written ? { name: written.author_name, avatar_url: written.author_avatar, club_id: written.author_club_id } : row
    // Not beside an error, nor after hiding the profile here: the page may still have the old name.
    const top = fan ?? ((error && !loading) || message ? null : onPage)
    const club = useClub(top?.club_id)
    const nation = useTeam(fan?.national_team_id)
    const theme = clubTheme(club)
    const close = () => dialog.current.close()

    useEffect(() => {
        if (!dialog.current.open) dialog.current.showModal()
        const overflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
            document.body.style.overflow = overflow
        }
    }, [])

    return (
        <dialog
            ref={dialog}
            role="dialog" // the page tours look for this attribute
            aria-labelledby="fan-card-title"
            onClose={onClose}
            onClick={(e) => e.target === dialog.current && close()} // beside the card
            onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} // closes only this, not what is open behind it
            style={theme ? { ...theme, ...cardTint(club) } : undefined}
            data-club-theme={theme ? 'on' : undefined}
            className="m-auto w-[calc(100vw-2rem)] max-w-md overflow-hidden rounded-2xl border border-fi-border bg-fi-surface p-0 text-left [--card-tint:var(--card-light-tint)] dark:[--card-tint:var(--card-dark-tint)] text-fi-text backdrop:bg-black/65 backdrop:backdrop-blur-[2px] motion-safe:animate-[fadeIn_0.2s_ease-out]"
        >
            {/* The bar stays; the rest scrolls below it. */}
            <div className={theme ? 'bg-[linear-gradient(90deg,var(--card-tint))]' : ''}>
                <span aria-hidden="true" className={`block h-2 ${theme ? 'bg-[linear-gradient(90deg,var(--club-band))]' : 'bg-fi-accent/40'}`} />
                <button
                    ref={closeButton}
                    type="button"
                    aria-label="Close"
                    onClick={close}
                    className={`mr-2 ml-auto grid size-11 cursor-pointer place-items-center rounded-xl hover:text-fi-strong focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fi-accent-light ${theme ? 'text-fi-text' : 'text-fi-muted'}`}
                >
                    <X className="size-5" aria-hidden="true" />
                </button>
            </div>
            <div className="flex max-h-[calc(100dvh-4rem-3.25rem)] flex-col gap-5 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">
                <p role="status" className="sr-only">
                    {message}
                </p>
                {top ? (
                    <div
                        className={`-mx-5 flex flex-col gap-5 px-5 sm:-mx-6 sm:px-6 ${theme ? 'bg-[linear-gradient(to_bottom,transparent_25%,var(--color-fi-surface)),linear-gradient(90deg,var(--card-tint))] pb-3' : ''}`}
                    >
                        <div className="flex items-center gap-4">
                            <PlayerAvatar key={top.avatar_url} name={top.name} photoUrl={top.avatar_url} className="size-20! border-2! border-fi-accent! text-2xl!" />
                            <div className="flex min-w-0 flex-1 flex-col gap-1">
                                <h2 id="fan-card-title" className="font-display text-xl leading-snug font-bold break-words text-fi-strong">
                                    {top.name}
                                </h2>
                                {(fan?.badge || fan?.is_you) && (
                                    <p className="flex flex-wrap gap-1.5">
                                        {fan.badge && <Pill tone="accent" className={theme ? 'bg-fi-accent! text-fi-on-accent!' : ''}>{BADGES[fan.badge]}</Pill>}
                                        {fan.is_you && <Pill>You</Pill>}
                                    </p>
                                )}
                                {!fan && <Skeleton className={`h-5 w-40 ${BONE}`} />}
                                {fan?.member_since && <p className={`text-sm ${theme ? 'text-fi-text' : 'text-fi-muted'}`}>Member since {monthOf(fan.member_since)}</p>}
                            </div>
                        </div>
                        {(club || nation) && (
                            <div className="flex flex-wrap gap-x-5 gap-y-2">
                                {club && <Team team={club} crest={club.logo_url} className="dark:has-[img]:bg-white!" />}
                                {nation && <Team team={nation} crest={nation.flag_url} />}
                            </div>
                        )}
                    </div>
                ) : (
                    <h2 id="fan-card-title" className={error ? 'font-display text-xl font-bold text-fi-strong' : 'sr-only'}>
                        Fan card
                    </h2>
                )}
                {fan ? (
                    <>
                        {fan.league && <League league={fan.league} />}
                        {fan.comments ? (
                            <Comments comments={fan.comments} onOpen={close} />
                        ) : (
                            <p className="text-sm text-fi-muted">There is nothing more to see on this profile.</p>
                        )}
                        {fan.moderation && (
                            <div className="flex flex-wrap items-center gap-2 border-t border-fi-border pt-4">
                                <HideProfile
                                    name={fan.name}
                                    publicId={fan.moderation.public_id}
                                    hidden={fan.moderation.hidden}
                                    onChanged={(_, text) => {
                                        setMessage(text)
                                        reload()
                                        onProfileChanged?.()
                                    }}
                                />
                            </div>
                        )}
                    </>
                ) : error && !loading ? (
                    <div role="alert" className="flex flex-col items-start gap-4">
                        <p className="text-sm text-fi-text">{commentError(error)}</p>
                        {error.status !== 404 && (
                            <Button
                                onClick={() => {
                                    closeButton.current.focus() // this button goes away
                                    reload()
                                }}
                            >
                                Try again
                            </Button>
                        )}
                    </div>
                ) : (
                    <Loading header={!top} />
                )}
            </div>
        </dialog>
    )
}

export default FanCard
