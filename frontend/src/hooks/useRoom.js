import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/useAuth'
import { deleteMessage, fetchMessages, postMessage } from '../services/communityApi'
import { commenterName } from '../utils/comments'
import { EMPTY_ROOM, newestId, withChanges, withLatest, withOlder } from '../utils/roomMessages'
import { useRoomChannel } from './useRoomChannel'

const PAGES_AT_ONCE = 5 // to close a gap after a long time without the channel
const MOVED_WAIT_MS = 2000 // everyone in the room asks again after a move: not all in the same moment

const oldestFirst = (page) => ({ ...page, messages: page.messages.toReversed() })

/**
 * One open chat room; mount it again for another. `row` is the room in the once-a-minute list (undefined if it isn't there),
 * `checks` counts that list's answers. `onLost` is called when the server says the room isn't there.
 *
 * Returns the state from utils/roomMessages.js, and `live` (see useRoomChannel), `problem` ('missing', 'closed', an error that left
 * nothing to show, or null), and what the user can do. The messages load at once, and again when the channel is joined, so that
 * none is missed in between. Without the channel they load once a minute.
 */
export function useRoom(id, row, checks, onLost) {
    const { supabase, user } = useAuth()
    const [state, setState] = useState(EMPTY_ROOM)
    const [problem, setProblem] = useState(null)
    const loads = useRef({ begun: 0, applied: 0 })
    const arrivals = useRef(0)
    const joinedAt = useRef(null) // the arrivals when the channel was joined, until a load has closed the gap before it
    const gone = useRef(new Set()) // ids of deleted messages
    const moving = useRef(null)
    const now = useRef(null)

    const load = useCallback(async () => {
        const mine = ++loads.current.begun
        const since = joinedAt.current ?? arrivals.current
        const joined = joinedAt.current
        try {
            const loaded = oldestFirst(await fetchMessages(id))
            const known = newestId(now.current.state.messages, since)
            for (let page = 1; page < PAGES_AT_ONCE && known && loaded.more && loaded.messages[0].id > known; page++) {
                const older = oldestFirst(await fetchMessages(id, loaded.messages[0].id))
                loaded.messages.unshift(...older.messages)
                loaded.more = older.more
            }
            if (mine < loads.current.applied) return // a later one was faster
            loads.current.applied = mine
            if (joinedAt.current === joined) joinedAt.current = null
            setState((s) => withLatest(s, loaded, since, gone.current))
            setProblem(null)
        } catch (error) {
            if (mine < loads.current.applied) return
            const lost = { 404: 'missing', 422: 'missing', 409: 'closed' }[error?.status] // 422: the address has no room number
            if (lost) {
                loads.current.applied = mine
                setState(EMPTY_ROOM)
            }
            setProblem(lost ?? error)
            if (lost === 'missing') now.current.onLost()
        }
    }, [id])

    const change = useCallback((added = [], removed = []) => {
        removed.forEach((messageId) => gone.current.add(messageId))
        const arrival = ++arrivals.current
        setState((s) => withChanges(s, added, gone.current, arrival))
    }, [])

    const live = useRoomChannel(supabase, state.room?.channel, {
        onJoined: () => {
            joinedAt.current ??= arrivals.current
            load()
        },
        onUpdate: ({ messages = [], removed = [] }) => {
            // A live message doesn't say whose it is. One with the user's own name may be from another tab of theirs: the server knows.
            const names = [commenterName(user), `Fan ${user.id.slice(0, 4)}`]
            const known = new Set(state.messages.map((m) => m.id))
            const news = messages.filter((m) => !known.has(m.id))
            const others = news.filter((m) => !names.includes(m.author_name))
            change(others, removed)
            if (others.length < news.length) load()
        },
        onMoved: () => {
            clearTimeout(moving.current)
            moving.current = setTimeout(load, Math.random() * MOVED_WAIT_MS)
        },
        onRetry: load,
    })

    useEffect(() => {
        now.current = { state, onLost }
    })

    useEffect(() => {
        load()
        return () => clearTimeout(moving.current)
    }, [load])

    // After each answer of the once-a-minute list: is anything different from what we have?
    const check = useRef(null)
    useEffect(() => {
        check.current = () => {
            const { room, messages } = state
            if (!room && !problem) return // the first load is still on its way
            if (problem === 'missing' || (problem === 'closed' && row?.state === 'closed')) return
            const differs = row && room && (['channel', 'state', 'joined'].some((k) => row[k] !== room[k]) || (row.last_message_id ?? 0) !== newestId(messages))
            if (live !== 'live' || differs || joinedAt.current !== null) load() // the last: the load after joining failed
        }
    })
    useEffect(() => {
        if (checks) check.current()
    }, [checks])

    const older = async () => {
        const before = state.messages[0].id
        const page = oldestFirst(await fetchMessages(id, before))
        setState((s) => withOlder(s, page, before, gone.current))
    }

    const post = async (body) => {
        try {
            change([await postMessage(id, body)])
        } catch (error) {
            if ([403, 404, 409].includes(error?.status)) load() // muted, or the room has changed
            throw error
        }
    }

    const remove = async (messageId) => {
        try {
            await deleteMessage(messageId)
        } catch (error) {
            if (error?.status !== 404) throw error // 404: already deleted, e.g. in another tab
        }
        change([], [messageId])
    }

    const retry = () => {
        setProblem(null)
        load()
    }

    return { ...state, live, problem: state.room ? null : problem, load, retry, older, post, remove }
}
