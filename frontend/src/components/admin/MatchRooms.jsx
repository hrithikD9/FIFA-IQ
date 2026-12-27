import React, { useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useApi } from '../../hooks/useApi'
import { useNow } from '../../hooks/useNow'
import { createMatchRoom, deleteMatchRoom, fetchMatchTeams, fetchNextMatch } from '../../services/communityApi'
import { DANGER_BUTTON, SMALL_BUTTON, textLang } from '../../utils/comments'
import { fold } from '../../utils/flags'
import { byKickoff, isOn, matchStatus } from '../../utils/matchRooms'
import { localDateTime } from '../../utils/time'
import ActionButton from '../community/ActionButton'
import MatchLogos from '../community/MatchLogos'
import RoomLogo from '../community/RoomLogo'
import RoomTools from '../community/RoomTools'
import { Button, ErrorState, Inset, Pill, Skeleton } from '../football/ui'
import { SearchBox } from '../onboarding/WizardSteps'
import { useConfirm } from '../useConfirm'

const FOUND = 30 // more only help who types
const nameOf = (club) => club.short_name || club.name
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** One club from a list with a search. `taken`: the id of the other one. */
const ClubPicker = ({ label, clubs, value, taken, onChange }) => {
    const id = useId()
    const [query, setQuery] = useState('')
    const box = useRef(null)
    const moved = useRef(false)

    // The pressed button is gone: the focus goes to what took its place.
    useEffect(() => {
        if (moved.current) box.current.querySelector(value ? 'button' : 'input').focus({ preventScroll: true })
        moved.current = false
    }, [value])
    const change = (club) => {
        moved.current = true
        setQuery('')
        onChange(club)
    }

    const wanted = fold(query)
    const found = clubs.filter((c) => c.id !== taken && [c.name, c.short_name, c.tla].some((n) => n && fold(n).includes(wanted)))
    return (
        <div ref={box} role="group" aria-labelledby={id} className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
            <p id={id} className="text-sm font-semibold text-fi-strong">
                {label}
            </p>
            {value ? (
                <Inset className="flex items-center gap-3 p-2">
                    <RoomLogo club={value} name={nameOf(value)} />
                    <p lang={textLang(value.name)} className="min-w-0 flex-1 text-sm font-semibold break-words text-fi-strong">
                        {nameOf(value)}
                    </p>
                    <button
                        type="button"
                        onClick={() => change(null)}
                        aria-label={`Choose another club than ${nameOf(value)}`}
                        title="Choose another club"
                        className="grid size-11 shrink-0 place-items-center rounded-lg text-fi-muted hover:bg-fi-strong/[0.05] hover:text-fi-strong"
                    >
                        <X className="size-5" aria-hidden="true" />
                    </button>
                </Inset>
            ) : (
                <>
                    <SearchBox value={query} onChange={setQuery} placeholder={`Search: ${label.toLowerCase()}`} />
                    <p role="status" className="sr-only">
                        {wanted && `${found.length} ${found.length === 1 ? 'club' : 'clubs'} found`}
                    </p>
                    {found.length === 0 ? (
                        <p className="px-1 text-sm text-fi-muted">No club found for “{query.trim()}”.</p>
                    ) : (
                        <ul aria-label={label} className="flex max-h-60 flex-col overflow-y-auto rounded-xl border border-fi-border [scrollbar-width:thin]">
                            {found.slice(0, FOUND).map((c) => (
                                <li key={c.id}>
                                    <button
                                        type="button"
                                        onClick={() => change(c)}
                                        className="flex min-h-12 w-full items-center gap-3 px-2 py-1.5 text-left hover:bg-fi-strong/[0.05] focus-visible:-outline-offset-2"
                                    >
                                        <RoomLogo club={c} name={nameOf(c)} className="size-9" />
                                        <span className="min-w-0">
                                            <span lang={textLang(c.name)} className="block text-sm font-semibold break-words text-fi-strong">
                                                {nameOf(c)}
                                            </span>
                                            <span className="block text-xs text-fi-muted">{c.league}</span>
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
        </div>
    )
}

/** The match of two clubs, found in the football data or with a time set by hand, and "Create". `onCreate(home, away, when)`. */
const ChosenMatch = ({ one, other, onCreate }) => {
    const query = useApi(`next-match:${one.id}:${other.id}`, (signal) => fetchNextMatch(one.id, other.id, signal))
    const fieldId = useId()
    const [time, setTime] = useState('')
    if (query.loading) {
        return (
            <div role="status">
                <span className="sr-only">Looking for their next match…</span>
                <Skeleton className="h-20" />
            </div>
        )
    }
    if (query.error) return <ErrorState title="Couldn't look for their match" error={query.error} onRetry={query.reload} />

    const { match, answered } = query.data
    const [home, away] = match?.home_id === other.id ? [other, one] : [one, other]
    const create = (when) => (
        <ActionButton variant="primary" onAction={() => onCreate(home, away, when)} busyText="Creating…" disabled={!when}>
            Create
        </ActionButton>
    )
    return (
        <Inset className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
            <MatchLogos match={{ home, away }} className="size-11" />
            <div role="status" className="min-w-0 flex-1 basis-56">
                <p className="font-semibold break-words text-fi-strong">
                    <span lang={textLang(home.name)}>{nameOf(home)}</span> vs <span lang={textLang(away.name)}>{nameOf(away)}</span>
                </p>
                {match ? (
                    <p className="text-sm text-fi-text">
                        {match.competition ? `${match.competition} · ` : ''}
                        {localDateTime(match.kickoff)} <span className="text-fi-muted">({zone()})</span>
                        {!match.time_known && <span className="block text-fi-muted">The exact time isn’t fixed yet. The room takes it over when it is.</span>}
                    </p>
                ) : (
                    <p className="text-sm text-fi-text">
                        {answered ? 'The football data has no next match between them: some cups aren’t in it. Set the kick-off yourself.' : 'The football data doesn’t answer right now. Try again, or set the kick-off yourself.'}
                    </p>
                )}
            </div>
            {match ? (
                create({ match_id: match.match_id })
            ) : (
                <div className="flex w-full flex-wrap items-end gap-3">
                    <div className="min-w-0 flex-1 basis-56">
                        <label htmlFor={fieldId} className="block text-[13px] text-fi-muted">
                            Kick-off in your time ({zone()})
                        </label>
                        <input
                            id={fieldId}
                            type="datetime-local"
                            value={time}
                            onChange={(e) => setTime(e.target.value)}
                            className="mt-1 min-h-11 w-full min-w-0 rounded-xl border border-fi-border bg-fi-inset px-3 text-sm text-fi-strong scheme-light focus:border-fi-accent focus:outline-none dark:scheme-dark"
                        />
                    </div>
                    {create(time && { kickoff: new Date(time).toISOString() })}
                    {!answered && <Button onClick={query.reload}>Try again</Button>}
                    <p className="basis-full text-xs text-fi-muted">The first club is at home. The room ends 3 and a half hours after the kick-off.</p>
                </div>
            )}
        </Inset>
    )
}

const CreateForm = ({ onCreated }) => {
    const query = useApi('match-teams', fetchMatchTeams)
    const [one, setOne] = useState(null)
    const [other, setOther] = useState(null)
    if (query.error) return <ErrorState title="Couldn't load the clubs" error={query.error} onRetry={query.reload} />
    if (!query.data) {
        return (
            <div role="status">
                <span className="sr-only">Loading the clubs…</span>
                <Skeleton className="h-40" />
            </div>
        )
    }
    const create = async (home, away, when) => {
        await createMatchRoom(home.id, away.id, when)
        onCreated(`The room for ${nameOf(home)} vs ${nameOf(away)} is open.`)
    }
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-4">
                <ClubPicker label="First club" clubs={query.data.teams} value={one} taken={other?.id} onChange={setOne} />
                <ClubPicker label="Second club" clubs={query.data.teams} value={other} taken={one?.id} onChange={setOther} />
            </div>
            {one && other && <ChosenMatch key={`${one.id}-${other.id}`} one={one} other={other} onCreate={create} />}
        </div>
    )
}

const PILLS = { open: ['Open', 'win'], read_only: ['Read-only', 'draw'], closed: ['Closed', 'loss'] }

const MatchRow = ({ room, onChanged, onDeleted }) => {
    const now = useNow()
    const ended = Boolean(room.ended_at)
    const [label, tone] = PILLS[room.state]
    const ask = useConfirm(() => ({
        title: `Delete the room for ${room.name}?`,
        text: 'Its messages, its invitations and the message in General go with it, at once. This can’t be undone.',
        action: 'Delete room',
        danger: true,
    }))
    return (
        <li>
            <Inset className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
                <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
                    {room.match && <MatchLogos match={room.match} />}
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <p lang={textLang(room.name)} className="font-semibold break-words text-fi-strong">
                                {room.name}
                            </p>
                            <Pill tone={ended && room.state !== 'closed' ? 'neutral' : tone}>{ended && room.state !== 'closed' ? 'Ended' : label}</Pill>
                        </div>
                        <p className="text-xs text-fi-muted">
                            {ended || isOn(room, now) ? `${matchStatus(room, now)} · kick-off` : 'Kick-off'} {localDateTime(room.kickoff)}
                            {!room.followed && ' (set by an admin)'}
                        </p>
                        {ended && <p className="text-xs text-fi-muted">Deleted {localDateTime(room.deleted_at)}</p>}
                    </div>
                </div>
                <dl className="grid w-full grid-cols-4 gap-3 text-sm sm:w-80">
                    {[
                        ['Invited', room.invited],
                        ['Joined', room.joined],
                        ['Not now', room.not_now],
                        ['Messages', room.messages_7d],
                    ].map(([name, value]) => (
                        <div key={name} className="flex flex-col justify-between">
                            <dt className="text-xs text-fi-muted">{name}</dt>
                            <dd className="font-semibold tabular-nums text-fi-strong">{value.toLocaleString()}</dd>
                        </div>
                    ))}
                </dl>
                <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 xl:w-[30rem]">
                    <RoomTools id={room.id} name={room.name} state={room.state} isAdmin ended={ended} onChanged={onChanged} />
                    <ActionButton
                        ask={ask}
                        onAction={async () => {
                            await deleteMatchRoom(room.id)
                            onDeleted()
                        }}
                        busyText="Deleting…"
                        aria-label={`Delete the room for ${room.name}`}
                        className={`${SMALL_BUTTON} ${DANGER_BUTTON}`}
                    >
                        Delete
                    </ActionButton>
                    <Link to={`/community/${room.id}`} aria-label={`Go to the ${room.name} room`} className="text-sm font-semibold text-fi-link hover:text-fi-accent-light">
                        Go to room →
                    </Link>
                </div>
            </Inset>
        </li>
    )
}

/** Match rooms on /admin: making one, and the list. `rooms`: those of the overview. `onChanged(room, state)`, `onListed(message)`: one was made or deleted. */
const MatchRooms = ({ rooms, onChanged, onListed }) => {
    const id = useId()
    const [open, setOpen] = useState(false)
    const [done, setDone] = useState('')
    const button = useRef(null)
    return (
        <section aria-labelledby={id} className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 id={id} className="font-semibold text-fi-strong">
                    Match rooms
                </h3>
                <Button
                    ref={button}
                    onClick={() => {
                        setOpen(!open)
                        setDone('')
                    }}
                    aria-expanded={open}
                    className={SMALL_BUTTON}
                >
                    {open ? 'Cancel' : 'Create a match room'}
                </Button>
            </div>
            {open && (
                <CreateForm
                    onCreated={(text) => {
                        setOpen(false)
                        setDone(text)
                        button.current?.focus({ preventScroll: true })
                        onListed(text)
                    }}
                />
            )}
            {done && <p className="text-sm text-fi-win">{done}</p>}
            {rooms.length ? (
                <ul aria-label="Match rooms" className="flex flex-col gap-3">
                    {rooms.toSorted(byKickoff).map((r) => (
                        <MatchRow
                            key={r.id}
                            room={r}
                            onChanged={(state) => onChanged(r, state)}
                            onDeleted={() => {
                                setDone('')
                                button.current?.focus({ preventScroll: true }) // its row goes
                                onListed(`The room for ${r.name} is deleted.`)
                            }}
                        />
                    ))}
                </ul>
            ) : (
                <p className="text-sm text-fi-muted">No match room now. It opens at once for everyone, and fans of both clubs are invited.</p>
            )}
        </section>
    )
}

export default MatchRooms
