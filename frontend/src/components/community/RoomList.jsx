import React, { useEffect, useId, useState } from 'react'
import { Search } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/useAuth'
import { useApi } from '../../hooks/useApi'
import { useNow } from '../../hooks/useNow'
import { searchRooms } from '../../services/communityApi'
import { textLang } from '../../utils/comments'
import { byKickoff, isOn, matchStatus } from '../../utils/matchRooms'
import { unreadIn } from '../../utils/unread'
import { ErrorState, Skeleton } from '../football/ui'
import ActionButton from './ActionButton'
import MatchLogos from './MatchLogos'
import Online from './Online'
import RequestRoom from './RequestRoom'
import RoomLogo from './RoomLogo'
import { roomLook } from './roomLook'
import UnreadBadge from './UnreadBadge'
import { useRoomClub } from './useRoomClub'

const MOST = 3
const SEARCH_WAIT_MS = 300
const ROW = 'flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left'

const about = ({ kind, state, joined, members }) => {
    if (state === 'closed') return 'Closed'
    const part = kind === 'general' ? 'everyone' : joined ? 'joined' : members ? `${members} ${members === 1 ? 'member' : 'members'}` : 'no members yet'
    return state === 'read_only' ? `${part} · read-only` : part
}

const MatchState = ({ room }) => {
    const now = useNow()
    if (room.state === 'closed') return 'Closed'
    return (
        <>
            <span className={isOn(room, now) ? 'font-semibold text-fi-live' : undefined}>{matchStatus(room, now)}</span>
            {room.state === 'read_only' && ' · read-only'}
        </>
    )
}

const RoomRow = ({ room, open, onOpen, onJoin }) => {
    const { club, name } = useRoomClub(room)
    const inside = (
        <>
            {room.match ? <MatchLogos match={room.match} /> : <RoomLogo club={club} general={room.kind === 'general'} name={room.name} />}
            <span className="min-w-0 flex-1">
                <span lang={textLang(name)} className="block text-[15px] font-semibold break-words text-fi-strong">
                    {name}
                </span>
                <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-fi-muted">
                    <Online count={room.online} />
                    <span>
                        {room.online != null && '· '}
                        {room.match ? <MatchState room={room} /> : about(room)}
                    </span>
                </span>
            </span>
            {!open && <UnreadBadge count={unreadIn(room)} />}
        </>
    )
    return (
        <li
            {...roomLook(club)}
            className={`flex flex-wrap items-center gap-2 rounded-xl border p-2 ${
                open ? 'border-fi-accent bg-(--room-light-bubble) dark:bg-(--room-dark-bubble)' : 'border-transparent hover:bg-fi-strong/[0.04]'
            }`}
        >
            {room.id ? (
                <Link to={`/community/${room.id}`} state={{ opened: true }} aria-current={open ? 'page' : undefined} className={ROW}>
                    {inside}
                </Link>
            ) : (
                // The club has no room yet: opening it makes one.
                <ActionButton onAction={() => onOpen(room)} busyText="Opening…" className="h-auto! min-w-0 flex-1 justify-start! gap-3! border-0! bg-transparent! p-0! text-left font-normal! whitespace-normal!">
                    {inside}
                </ActionButton>
            )}
            {room.kind === 'club' && !room.joined && room.state !== 'closed' && (
                <ActionButton variant="primary" onAction={() => onJoin(room)} busyText="Joining…" aria-label={`Join ${name}`}>
                    Join
                </ActionButton>
            )}
        </li>
    )
}

const Rooms = ({ title, note, rooms, openId, ...actions }) => {
    const id = useId()
    return (
        <section aria-labelledby={id} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3 px-2">
                <h2 id={id} className="text-[11px] font-semibold tracking-[0.12em] text-fi-muted uppercase">
                    {title}
                </h2>
                {note && <p className="text-xs font-semibold text-fi-muted">{note}</p>}
            </div>
            <ul className="flex flex-col gap-1">
                {rooms.map((r) => (
                    <RoomRow key={r.id ?? `club-${r.club_id}`} room={r} open={r.id != null && r.id === openId} {...actions} />
                ))}
            </ul>
        </section>
    )
}

const Loading = ({ children }) => (
    <div role="status" className="flex flex-col gap-2">
        <span className="sr-only">{children}</span>
        {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14" />
        ))}
    </div>
)

const Found = ({ text, request, ...rest }) => {
    const { data, error, loading, reload } = useApi(`community-search:${text}`, (signal) => searchRooms(text, signal))
    if (error) return <ErrorState title="Couldn't search" error={error} onRetry={reload} />
    if (loading) return <Loading>Searching…</Loading>
    return (
        <>
            <p role="status" className={data.rooms.length ? 'sr-only' : 'px-2 text-sm text-fi-muted'}>
                {data.rooms.length ? `${data.rooms.length} found` : `No club found for “${text}”.`}
            </p>
            {data.rooms.length > 0 ? <Rooms title="Clubs found" rooms={data.rooms} {...rest} /> : request}
        </>
    )
}

/** The left column: search, General and the user's club rooms, match rooms, their favourite club's, and the others with members. `query` is useRooms(). `note`: what to say first. */
const RoomList = ({ query, openId, onOpen, onJoin, heading, note }) => {
    const { user } = useAuth()
    const searchId = useId()
    const [typed, setTyped] = useState('')
    const [text, setText] = useState('')
    const [joins, setJoins] = useState(0)
    const wanted = typed.trim()

    useEffect(() => {
        const timer = setTimeout(() => setText(wanted), SEARCH_WAIT_MS)
        return () => clearTimeout(timer)
    }, [wanted])

    const { rooms, requests, error, refresh } = query
    const matches = (rooms ?? []).filter((r) => r.kind === 'match').sort(byKickoff)
    const clubs = (rooms ?? []).filter((r) => r.kind === 'club')
    const joined = clubs.filter((r) => r.joined)
    const isFavourite = (r) => r.club_id != null && r.club_id === user?.favoriteClub?.id
    const favourite = clubs.filter((r) => !r.joined && isFavourite(r))
    const others = clubs.filter((r) => !r.joined && !isFavourite(r)).sort((a, b) => (b.online ?? 0) - (a.online ?? 0) || b.members - a.members)
    const actions = {
        openId,
        onOpen,
        onJoin: async (room) => {
            await onJoin(room)
            setTyped('')
            setText('')
            setJoins((n) => n + 1) // also closes the request form that may have offered this room
        },
    }
    const request = (startName) => (
        <RequestRoom key={joins} asked={requests} startName={startName} offer={(found) => <Rooms title="Its room" rooms={found} {...actions} />} onChanged={refresh} />
    )

    return (
        <div className="flex h-full flex-col gap-5 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <header className="px-2">
                <h1 ref={heading} tabIndex={-1} className="font-display text-3xl font-bold text-fi-strong outline-none">
                    Community
                </h1>
                <p className="mt-1 text-[13px] text-fi-muted">Everyone is in General. Join up to {MOST} club rooms; each one wears its club’s colours.</p>
            </header>
            {note && (
                <p role="status" className="mx-2 rounded-xl border border-fi-border bg-fi-inset px-3 py-2.5 text-sm text-fi-text">
                    {note}
                </p>
            )}
            <div className="px-2">
                <label htmlFor={searchId} className="text-[13px] text-fi-muted">
                    Find a club
                </label>
                <div className="relative mt-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fi-muted" aria-hidden="true" />
                    <input
                        id={searchId}
                        type="search"
                        value={typed}
                        maxLength={60}
                        autoComplete="off"
                        placeholder="Search all clubs"
                        onChange={(e) => setTyped(e.target.value)}
                        className="min-h-11 w-full rounded-xl border border-fi-border bg-fi-inset pr-3 pl-9 text-sm text-fi-strong placeholder:text-fi-muted focus:border-fi-accent focus:outline-none"
                    />
                </div>
            </div>
            {wanted && text ? (
                <Found key={text} text={text} request={request(text)} {...actions} />
            ) : rooms ? (
                <>
                    <Rooms title="Your rooms" note={`${joined.length} of ${MOST} club rooms`} rooms={[...rooms.filter((r) => r.kind === 'general'), ...joined]} {...actions} />
                    {matches.length > 0 && <Rooms title="Match rooms" note="For everyone" rooms={matches} {...actions} />}
                    {favourite.length > 0 && <Rooms title="Your favourite club" rooms={favourite} {...actions} />}
                    {others.length > 0 && <Rooms title="Other clubs" rooms={others} {...actions} />}
                    <p className="px-2 text-xs text-fi-muted">Every other club in our list has a room too: find it with the search.</p>
                    {request()}
                </>
            ) : error ? (
                <ErrorState title="Couldn't load the rooms" error={error} onRetry={refresh} />
            ) : (
                <Loading>Loading the rooms…</Loading>
            )}
        </div>
    )
}

export default RoomList
