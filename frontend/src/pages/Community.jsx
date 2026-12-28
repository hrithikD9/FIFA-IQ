import React, { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { EmptyState, Skeleton } from '../components/football/ui'
import Room from '../components/community/Room'
import RoomList from '../components/community/RoomList'
import { addFlagFont } from '../components/community/flagFont'
import { useNotifications } from '../context/useNotifications'
import { useTeam } from '../hooks/useClub'
import { useRooms } from '../hooks/useRooms'
import { joinRoom, openClubRoom } from '../services/communityApi'
import { INVITE } from '../utils/notifications'
import { setUnread, unreadTotal } from '../utils/unread'
import { usePageTitle } from '../hooks/usePageTitle'

const WIDE = '(min-width: 1024px)' // the list and the room side by side

const subscribe = (onChange) => {
    const query = window.matchMedia?.(WIDE)
    query?.addEventListener('change', onChange)
    return () => query?.removeEventListener('change', onChange)
}
const isWide = () => window.matchMedia?.(WIDE).matches ?? true

const GONE = 'That room isn’t there any more. A match room is deleted 24 hours after its match.'

const mayOpen = (room) => Boolean(room) && room.state !== 'closed' && (room.kind !== 'club' || room.joined)

/**
 * /community and /community/<room>: the rooms, and the open one. On small screens one of the two at a time; on wide ones General is open
 * first, except when the user came for unread messages in several rooms (`pick` in the link's state) or for a room that isn't there (`gone`):
 * then they choose.
 */
const Community = () => {
    usePageTitle('Community')
    const { roomId } = useParams()
    const navigate = useNavigate()
    const query = useRooms()
    useTeam(0) // asks for our team list at once, so that the clubs' names are there with the rooms
    const wide = useSyncExternalStore(subscribe, isWide)
    const heading = useRef(null)
    const { state } = useLocation()
    const choose = Boolean(state?.pick || state?.gone)
    const cameBack = Boolean(!roomId && (choose || (!wide && state?.opened)))
    const openId = roomId ? Number(roomId) : wide && !choose ? query.rooms?.find((r) => r.kind === 'general')?.id : undefined

    // They came for the unread messages in this room, but it was closed or they have left it since: the list.
    const arrived = useRef(false)
    useEffect(() => {
        if (arrived.current || !query.rooms) return
        arrived.current = true
        if (state?.unread && !mayOpen(query.rooms.find((r) => r.id === openId))) navigate('/community', { replace: true, state: { pick: true } })
    }, [query.rooms, state, openId, navigate])

    const gone = useCallback(() => navigate('/community', { replace: true, state: { gone: true } }), [navigate])

    // An admin decided a request of theirs: its notice is here before the next check of the rooms.
    const { status, items } = useNotifications()
    const notice = items.reduce((newest, n) => (n.kind === 'account' ? Math.max(newest, n.id) : newest), 0)
    const seenNotice = useRef(null) // the newest one already known; null until they are loaded
    const waiting = query.requests.length > 0
    const { refresh } = query
    useEffect(() => {
        if (status !== 'ready') return
        if (waiting && seenNotice.current !== null && notice > seenNotice.current) refresh()
        seenNotice.current = Math.max(seenNotice.current ?? 0, notice)
    }, [status, notice, waiting, refresh])

    // They joined a room by its invitation, on top of this page.
    const joined = items.filter((n) => n.kind === INVITE && n.data?.answer === 'join').length
    const seenJoined = useRef(null)
    useEffect(() => {
        if (status !== 'ready') return
        if (seenJoined.current !== null && joined > seenJoined.current) refresh()
        seenJoined.current = joined
    }, [status, joined, refresh])

    useEffect(addFlagFont, [])

    // For the button on the other pages. The open room is read.
    const { rooms, checks } = query
    useEffect(() => {
        if (checks) setUnread(unreadTotal(rooms.filter((r) => r.id !== openId)))
    }, [rooms, checks, openId])

    useEffect(() => {
        if (cameBack) heading.current?.focus()
    }, [cameBack])

    if (query.unavailable) {
        return (
            <EmptyState as="h1" title="Community isn’t available">
                It isn’t open to you right now.
            </EmptyState>
        )
    }

    const open = async (room) => {
        const { id } = await openClubRoom(room.club_id)
        navigate(`/community/${id}`, { state: { opened: true } })
    }
    const join = async (room) => {
        const id = room.id ?? (await openClubRoom(room.club_id)).id
        await joinRoom(id)
        navigate(`/community/${id}`, { state: { opened: true } })
        await query.refresh()
    }

    return (
        // Phones: from edge to edge, and exactly as high as the screen below the top bar (without the keyboard), so the message box is always in view.
        <div className="flex h-[calc(100dvh-77px-env(safe-area-inset-top))] overflow-hidden bg-fi-surface max-lg:-mx-4 max-lg:-mt-6 max-lg:-mb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:max-lg:-mx-8 lg:h-[calc(100dvh-77px-3rem)] lg:rounded-2xl lg:border lg:border-fi-border">
            {(wide || !roomId) && (
                <div className="min-w-0 flex-1 lg:max-w-72 lg:border-r lg:border-fi-border xl:max-w-80">
                    <RoomList query={query} openId={openId} onOpen={open} onJoin={join} heading={heading} note={state?.gone && !wide && GONE} />
                </div>
            )}
            {(wide || roomId) && (
                <div className="min-w-0 flex-1 lg:flex-[2]">
                    {openId != null ? (
                        <Room key={openId} id={openId} row={query.rooms?.find((r) => r.id === openId)} checks={query.checks} leftOut={query.leftOut} onChanged={query.refresh} onMissing={gone} single={!wide} />
                    ) : choose ? (
                        <div role="status" className="grid h-full place-items-center p-4">
                            <EmptyState title="Pick a room">{state.gone ? GONE : 'The red numbers show where you have unread messages.'}</EmptyState>
                        </div>
                    ) : (
                        !query.error && <Skeleton className="m-4 h-64" />
                    )}
                </div>
            )}
        </div>
    )
}

export default Community
