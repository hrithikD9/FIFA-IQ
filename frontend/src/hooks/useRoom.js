import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/useAuth'
import { useNotifications } from '../context/useNotifications'
import { addReaction, deleteMessage, fetchMessages, postMessage, removeMessage, removeReaction, reportMessage, sendTyping } from '../services/communityApi'
import { commenterName } from '../utils/comments'
import { EMPTY_ROOM, newestId, withAnswers, withChanges, withLatest, withOlder, withReactions } from '../utils/roomMessages'
import { useRole } from './useRole'
import { useRoomChannel } from './useRoomChannel'

const PAGES_AT_ONCE = 5 // to close a gap after a long time without the channel
const TYPING_EVERY_MS = 3000
const TYPING_SHOWN_MS = 6000 // after they last typed something
const ALL_WAIT_MS = 2000 // when everyone in the room asks again, e.g. after a move: not all in the same moment

const oldestFirst = (page) => ({ ...page, messages: page.messages.toReversed() })

/**
 * One open chat room; mount it again for another. `row` is the room in the once-a-minute list (undefined if it isn't there),
 * `checks` counts that list's answers. `onLost` is called when the server says the room isn't there: it asks for the list again
 * and returns an error, or null.
 *
 * Returns the state from utils/roomMessages.js, and `live` (see useRoomChannel), `problem` ('missing', 'closed', an error that left
 * nothing to show, or null), `reported` (the ids the user reported here; the server doesn't say which before), `canModerate`, `isAdmin`, `typists` (the names of others who are typing), and what the user can do. The messages load at once, and again when the channel is joined, so that
 * none is missed in between. Without the channel they load once a minute.
 */
export function useRoom(id, row, checks, onLost) {
    const { supabase, user } = useAuth()
    const [state, setState] = useState(EMPTY_ROOM)
    const [problem, setProblem] = useState(null)
    const [reported, setReported] = useState(() => new Set())
    const [typists, setTypists] = useState({}) // key: name
    const typing = useRef({ timers: new Map(), sentAt: -Infinity })
    const role = useRole().data
    const canModerate = Boolean(role?.can_moderate)
    const { items, status } = useNotifications()
    const loads = useRef({ begun: 0, applied: 0 })
    const arrivals = useRef(0)
    const joinedAt = useRef(null) // the arrivals when the channel was joined, until a load has closed the gap before it
    const gone = useRef(new Map()) // deleted messages, by id: the arrival number of the news
    const heard = useRef(null) // the newest notice about the user's own account
    const moving = useRef(null)
    const now = useRef(null)

    // What the server still shows after we heard that it is gone is there again.
    const believe = useCallback((shown, since) => shown.forEach((m) => gone.current.get(m.id) <= since && gone.current.delete(m.id)), [])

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
            believe(loaded.messages, since)
            setState((s) => withLatest(s, loaded, since, gone.current))
            setProblem(null)
        } catch (error) {
            if (mine < loads.current.applied) return
            const lost = [404, 409, 422].includes(error?.status) // 422: the address has no room number
            if (lost) {
                loads.current.applied = mine
                setState(EMPTY_ROOM)
            }
            if (!lost || error.status === 409) return setProblem(lost ? 'closed' : error)
            // The room or all of Community? Until the list has answered, the page only says that it is loading.
            setProblem(null)
            const refused = await now.current.onLost()
            if (mine < loads.current.applied || refused?.status === 404) return // 404: the page says that Community isn't available
            setProblem(refused ?? 'missing')
        }
    }, [id, believe])

    const change = useCallback((added = [], removed = []) => {
        const arrival = ++arrivals.current
        removed.forEach((messageId) => gone.current.set(messageId, arrival))
        setState((s) => withChanges(s, added, gone.current, arrival))
    }, [])

    const count = (counts, own) => {
        const counted = ++arrivals.current
        setState((s) => withReactions(s, counts, counted, own))
    }

    // Messages that were hidden or are shown again. A hidden one stays for its author and for moderators: the server knows.
    const askAbout = async (ids) => {
        for (let left = ids.toSorted((a, b) => b - a); left.length; ) {
            const since = arrivals.current
            const page = await fetchMessages(id, left[0] + 1)
            const end = page.more ? page.messages.at(-1).id : 0
            const there = new Set(page.messages.map((m) => m.id))
            const asked = left.filter((i) => i >= end)
            believe(page.messages, since)
            const arrival = ++arrivals.current
            setState((s) => withAnswers(s, page.messages.filter((m) => asked.includes(m.id) && !gone.current.has(m.id)), arrival))
            change([], asked.filter((i) => !there.has(i)))
            left = left.filter((i) => i < end)
        }
    }

    /** Someone else is typing, or done (`name` is null). */
    const hear = (key, name) => {
        const { timers } = typing.current
        const quiet = () => setTypists((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key)))
        clearTimeout(timers.get(key))
        if (name === null) return quiet()
        setTypists((all) => ({ ...all, [key]: name }))
        timers.set(key, setTimeout(quiet, TYPING_SHOWN_MS))
    }

    const live = useRoomChannel(supabase, state.room?.channel, {
        onJoined: () => {
            joinedAt.current ??= arrivals.current
            load()
        },
        onUpdate: ({ messages = [], removed = [], restored = [], reactions = {}, typing: typed = {} }) => {
            Object.entries(typed).forEach(([key, name]) => key !== state.room.you && hear(key, name))
            // A live message doesn't say whose it is. One with the user's own name may be from another tab of theirs: the server knows.
            const names = [commenterName(user), `Fan ${user.id.slice(0, 4)}`]
            const known = new Set(state.messages.map((m) => m.id))
            const unsure = state.messages.filter((m) => (m.is_mine || canModerate) && removed.includes(m.id)).map((m) => m.id)
            const news = messages.filter((m) => !known.has(m.id))
            const others = news.filter((m) => !names.includes(m.author_name))
            change(others, removed.filter((i) => !unsure.includes(i)))
            count(reactions)
            if (unsure.length) askAbout(unsure).catch(() => {}) // they stay until the next load
            if (restored.length) setTimeout(() => askAbout(restored).catch(() => {}), Math.random() * ALL_WAIT_MS)
            if (others.length < news.length) load()
        },
        onMoved: () => {
            clearTimeout(moving.current)
            moving.current = setTimeout(load, Math.random() * ALL_WAIT_MS)
        },
        onRetry: load,
    })

    useEffect(() => {
        now.current = { state, onLost }
    })

    useEffect(() => {
        const { timers } = typing.current
        load()
        return () => {
            clearTimeout(moving.current)
            timers.forEach(clearTimeout)
        }
    }, [load])

    // Muted, or able to write again: the notice comes at once, and the server says the rest.
    const newest = items.find((n) => n.kind === 'account')?.id ?? 0
    useEffect(() => {
        if (status !== 'ready') return
        if (heard.current !== null && newest > heard.current) load()
        heard.current = newest
    }, [status, newest, load])

    // After each answer of the once-a-minute list: is anything different from what we have?
    const check = useRef(null)
    useEffect(() => {
        check.current = () => {
            const { room, messages } = state
            if (!room && !problem) return // the first load is still on its way
            if (problem === 'missing' || (problem === 'closed' && row?.state === 'closed')) return
            const visible = messages.filter((m) => m.hidden_reports == null) // as in the list
            const differs = row && room && (['channel', 'state', 'joined', 'kickoff'].some((k) => row[k] !== room[k]) || (row.last_message_id ?? 0) !== newestId(visible))
            const over = room?.kind === 'match' && !row // deleted, 24 hours after its match
            if (live !== 'live' || differs || over || joinedAt.current !== null) load() // the last: the load after joining failed
        }
    })
    useEffect(() => {
        if (checks) check.current()
    }, [checks])

    const older = async () => {
        const before = state.messages[0].id
        const since = arrivals.current
        const page = oldestFirst(await fetchMessages(id, before))
        believe(page.messages, since)
        setState((s) => withOlder(s, page, before, gone.current))
    }

    /** The user typed something. */
    const type = () => {
        if (!row?.typing || Date.now() - typing.current.sentAt < TYPING_EVERY_MS) return
        typing.current.sentAt = Date.now()
        sendTyping(id).catch(() => {}) // only a hint for the others
    }

    const post = async (body, mentions) => {
        try {
            change([await postMessage(id, body, mentions)])
            typing.current.sentAt = -Infinity
        } catch (error) {
            if ([403, 404, 409].includes(error?.status)) load() // muted, or the room has changed
            throw error
        }
    }

    const drop = (action) => async (messageId) => {
        try {
            await action(messageId)
        } catch (error) {
            if (error?.status !== 404) throw error // 404: already deleted, e.g. in another tab
        }
        change([], [messageId])
    }

    /** For moderators: `mute` is the new one of this message's author, or null. The load brings it to their other messages. */
    const authorMuted = (messageId, mute) => {
        setState((s) => withAnswers(s, [{ id: messageId, author_mute: mute }]))
        load()
    }

    /** Reacting to or reporting someone else's message. If it isn't there any more, it goes here too. */
    const about = async (messageId, action) => {
        try {
            return await action()
        } catch (error) {
            if (error?.status === 404) change([], [messageId])
            if ([403, 404, 409].includes(error?.status)) load() // as in post
            throw error
        }
    }
    const react = (messageId, emoji, on) =>
        about(messageId, async () => {
            const { reactions } = await (on ? addReaction : removeReaction)(messageId, emoji)
            count({ [messageId]: reactions }, { emoji, on })
        })
    const report = (messageId) =>
        about(messageId, async () => {
            await reportMessage(messageId)
            setReported((ids) => new Set(ids).add(messageId))
        })

    const retry = () => {
        setProblem(null)
        load()
    }

    return { ...state, live, problem: state.room ? null : problem, reported, canModerate, isAdmin: role?.role === 'admin', typists: Object.values(typists), type, load, retry, older, post, remove: drop(deleteMessage), removeOther: drop(removeMessage), authorMuted, react, report }
}
