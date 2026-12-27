import React, { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft, Shield } from 'lucide-react'
import { useNow } from '../../hooks/useNow'
import { useReadRoom } from '../../hooks/useReadRoom'
import { useRoom } from '../../hooks/useRoom'
import { joinRoom, leaveRoom } from '../../services/communityApi'
import { textLang } from '../../utils/comments'
import { endText, matchStatus } from '../../utils/matchRooms'
import { EmptyState, ErrorState, Eyebrow, Skeleton } from '../football/ui'
import ActionButton from './ActionButton'
import Band from './Band'
import MatchLogos from './MatchLogos'
import MessageForm from './MessageForm'
import Online from './Online'
import RoomLogo from './RoomLogo'
import RoomMessages from './RoomMessages'
import RoomTools from './RoomTools'
import Typing from './Typing'
import { matchLook, roomLook } from './roomLook'
import { useRoomClub } from './useRoomClub'

const LIVE = {
    live: 'Live',
    connecting: 'Connecting…',
    off: 'Not live right now: checks for new messages every minute',
}

/** One room: who and what it is, its messages, and the message box or "Join". `row` and `checks`: see useRoom. `leftOut`: see Reactions. `onChanged`: the user joined or left, or it isn't in the list yet. `onMissing`: there is no such room (any more). */
const Room = ({ id, row, checks, leftOut, onChanged, onMissing, single }) => {
    const chat = useRoom(id, row, checks, onChanged)
    const { live, problem, messages, load, isAdmin } = chat
    const room = chat.room ?? row
    const { club, name } = useRoomClub(room)
    const heading = useRef(null)
    const opened = useLocation().state?.opened
    const [justJoined, setJustJoined] = useState(false)
    const [tools, setTools] = useState(false)
    const isClub = room?.kind === 'club'
    const match = room?.match // of a match room: both clubs and the competition
    const ended = Boolean(room?.ended_at)
    const now = useNow()
    const preview = isClub && !room.joined
    useReadRoom(id, chat.room && !preview ? (messages.at(-1)?.id ?? (match ? 0 : null)) : null)
    const quiet = match && live === 'live' // "Live" says there that the match is on
    const Title = single ? 'h1' : 'h2'

    useEffect(() => {
        if (opened) heading.current.focus({ preventScroll: true })
    }, [opened])

    useEffect(() => {
        if (problem === 'missing') onMissing()
    }, [problem, onMissing])

    // A match room that was made after the list was asked for, opened from General or its invitation.
    const isNew = Boolean(chat.room?.match) && !row
    useEffect(() => {
        if (isNew) onChanged()
    }, [isNew, onChanged])

    const join = async () => {
        await joinRoom(id)
        setJustJoined(true)
        await Promise.all([load(), onChanged()])
    }
    const leave = async () => {
        await leaveRoom(id)
        setJustJoined(false)
        heading.current?.focus({ preventScroll: true })
        await Promise.all([load(), onChanged()])
    }
    const mayModerate = chat.room && chat.canModerate && (isAdmin || !ended)
    const roomTools = (state) => <RoomTools id={id} name={name} state={state} isAdmin={isAdmin} ended={ended} onChanged={() => Promise.all([load(), onChanged()])} />

    return (
        <section {...(match ? matchLook(match.home, match.away) : roomLook(club))} aria-label={room ? `${name} room` : 'Room'} className="flex h-full min-w-0 flex-col">
            <Band match={match} className="h-2 [background-size:96px_100%]" />
            <header
                className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-fi-border px-3 py-2 sm:px-6 sm:py-3 ${match ? 'bg-(image:--room-light-header) dark:bg-(image:--room-dark-header)' : 'bg-fi-surface'}`}
            >
                {single && (
                    <Link
                        to="/community"
                        state={{ opened: true }}
                        aria-label="Back to the rooms"
                        className="grid size-10 shrink-0 place-items-center rounded-lg text-fi-muted hover:bg-fi-strong/[0.05] hover:text-fi-strong"
                    >
                        <ArrowLeft className="size-5" aria-hidden="true" />
                    </Link>
                )}
                {match ? (
                    <MatchLogos match={match} className="size-9 sm:size-14" />
                ) : (
                    room && <RoomLogo club={club} general={room.kind === 'general'} name={room.name} className="size-10 sm:size-14" />
                )}
                <div className="min-w-0 flex-1">
                    {room && <Eyebrow className="hidden sm:block">{match ? ['Match room', match.competition].filter(Boolean).join(' · ') : isClub ? 'Club room' : 'Everyone’s room'}</Eyebrow>}
                    <Title ref={heading} tabIndex={-1} lang={textLang(name)} className="font-display text-lg leading-tight font-bold break-words text-fi-strong outline-none sm:text-2xl">
                        {room ? name : problem === 'missing' ? 'Room not found' : 'Room'}
                    </Title>
                    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-fi-muted">
                        {match && <span className="font-semibold text-fi-text">{matchStatus(room, now)}</span>}
                        {match && row?.online != null && <span aria-hidden="true">·</span>}
                        <Online count={row?.online} />
                        {((row?.online != null && (live || preview)) || (match && live)) && !quiet && <span aria-hidden="true">·</span>}
                        {live ? !quiet && <span>{LIVE[live]}</span> : preview && chat.room && <span>Not live until you join</span>}
                    </p>
                </div>
                {mayModerate && (
                    <button
                        type="button"
                        onClick={() => setTools(!tools)}
                        aria-expanded={tools}
                        aria-label={`Moderate the ${name} room`}
                        title="Moderate the room"
                        className="grid size-10 shrink-0 place-items-center rounded-lg text-fi-muted hover:bg-fi-strong/[0.05] hover:text-fi-strong"
                    >
                        <Shield className="size-5" aria-hidden="true" />
                    </button>
                )}
                {isClub && room.joined && (
                    <ActionButton onAction={leave} busyText="Leaving…" aria-label={`Leave ${name}`} className="px-3!">
                        <span>
                            Leave<span className="hidden sm:inline"> room</span>
                        </span>
                    </ActionButton>
                )}
                {mayModerate && tools && <div className="basis-full">{roomTools(chat.room.state)}</div>}
            </header>

            <div className="relative flex min-h-0 flex-1 flex-col bg-(--room-light-page) dark:bg-(--room-dark-page)">
                {club?.logo_url && (
                    <img src={club.logo_url} alt="" aria-hidden="true" className="pointer-events-none absolute right-4 bottom-4 size-[min(60%,18rem)] object-contain opacity-[0.07]" />
                )}
                {problem === 'missing' ? (
                    <EmptyState title="That room isn’t there" className="m-4">
                        Pick another one from the list.
                    </EmptyState>
                ) : problem === 'closed' ? (
                    <>
                        <EmptyState title="This room is closed" className="m-4">
                            {room?.joined ? 'An admin closed it. It still counts as one of your 3 club rooms until you leave it.' : 'An admin closed it. Pick another one from the list.'}
                        </EmptyState>
                        {isAdmin && <div className="mx-auto">{roomTools('closed')}</div>}
                    </>
                ) : problem ? (
                    <ErrorState title="Couldn't load the messages" error={problem} onRetry={chat.retry} className="m-4" />
                ) : !chat.room ? (
                    <div role="status" className="flex flex-col gap-3 p-4 sm:px-6">
                        <span className="sr-only">Loading the messages…</span>
                        <Skeleton className="h-16 w-3/5" />
                        <Skeleton className="h-16 w-2/5" />
                        <Skeleton className="h-16 w-1/2 self-end" />
                    </div>
                ) : (
                    <RoomMessages label={`Messages in ${name}`} chat={chat} canWrite={!preview && room.state === 'open'} leftOut={leftOut}>
                        {messages.length === 0 && (
                            <div className="m-auto max-w-xs py-8 text-center">
                                <p className="font-medium text-fi-text">No messages yet</p>
                                <p className="mt-1 text-sm text-fi-muted">
                                    {ended ? 'Nobody wrote here.' : room.state === 'read_only' ? 'Nobody can write here right now.' : preview ? 'Join the room to write the first one.' : 'Write the first one below.'}
                                </p>
                            </div>
                        )}
                    </RoomMessages>
                )}
            </div>

            {chat.room && (
                <footer className="border-t border-fi-border bg-fi-surface px-3 pt-3 has-[form]:pt-0.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
                    {preview ? (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <p className="min-w-0 flex-1 basis-48 text-sm text-fi-muted">
                                {room.state === 'read_only' ? 'This room is read-only right now. Join to get its messages live.' : 'You are reading this room. Join to write and to get its messages live.'}
                            </p>
                            <ActionButton variant="primary" onAction={join} busyText="Joining…" className="min-w-0 whitespace-normal! wrap-anywhere">
                                Join {name}
                            </ActionButton>
                        </div>
                    ) : ended ? (
                        <p role="status" className="text-sm text-fi-text">
                            {endText(room, now)}
                        </p>
                    ) : room.state === 'read_only' ? (
                        <p className="text-sm text-fi-muted">This room is read-only right now: you can read it, but nobody can write.</p>
                    ) : (
                        <>
                            <Typing names={chat.typists} />
                            <MessageForm roomId={id} roomName={name} canMention={Boolean(row?.mentions)} onSend={chat.post} onType={chat.type} mutedUntil={chat.mutedUntil} autoFocus={justJoined} />
                        </>
                    )}
                </footer>
            )}
        </section>
    )
}

export default Room
