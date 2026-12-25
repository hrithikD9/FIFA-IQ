import { useEffect, useRef, useState } from 'react'
import {
    deleteComment, editComment, fetchComments, fetchReplies, likeComment, postComment, removeComment, reportComment, unlikeComment,
} from '../services/commentsApi'
import { topComments } from '../utils/comments'
import { applyChange, applyToReplies, isKnown, needsReload } from '../utils/liveComments'
import { useRealtimeChannel } from './useRealtimeChannel'

const PAGE = 20
const MAX = 200 // the most the server returns at once

/**
 * A match's comments: the list in the chosen order, the two most liked (`top`), and the user's
 * own changes to them. `comments` is null until the first load. While a new order or more
 * comments load, the current ones stay. The changes throw when the server refuses.
 * `threads` has the replies to the comments opened with openThread(), by comment id.
 *
 * Other people's changes arrive through Realtime while the page is open. After a gap in the
 * connection, or in a tab that is visible again, the list is loaded again: `quiet`ly, so
 * without dimming it, and a failure isn't shown.
 */
export function useMatchComments(matchId, supabase, userId) {
    const [query, setQuery] = useState({ sort: 'newest', limit: PAGE })
    const [data, setData] = useState(null)
    const [done, setDone] = useState({ query: null, error: null }) // the last finished load
    const [reported, setReported] = useState(() => new Set()) // ids; the server doesn't say which were reported before
    const changes = useRef(0) // the user's own changes so far
    const posted = useRef(new Set()) // ids of the user's comments and replies from this tab
    const liking = useRef(new Set()) // ids with a like or unlike on its way
    const arrived = useRef(null) // Realtime changes since the current load began; null when none is running
    const arrivedReplies = useRef(new Map()) // the same for each thread being loaded, by comment id

    useEffect(() => {
        const controller = new AbortController()
        const before = changes.current
        arrived.current = []
        fetchComments(matchId, { sort: query.sort, limit: query.limit }, controller.signal).then(
            (body) => {
                if (controller.signal.aborted) return
                // Changed while loading: this answer may lack it, so ask again.
                if (changes.current !== before) return setQuery((q) => ({ ...q }))
                // The answer may be older than what arrived meanwhile.
                const loaded = { sort: query.sort, top: body.top, comments: body.comments, total: body.total, canModerate: Boolean(body.can_moderate), mutedUntil: body.muted_until }
                const latest = arrived.current.reduce((d, payload) => applyChange(d, payload, posted.current), loaded)
                setData((d) => ({ ...latest, threads: d?.threads ?? {} }))
                arrived.current = null
                setDone({ query, error: null })
            },
            (error) => {
                if (controller.signal.aborted) return
                arrived.current = null
                setDone((last) => ({ query, error: query.quiet ? last.error : error }))
            },
        )
        return () => controller.abort()
    }, [matchId, query, userId])

    const loading = done.query !== query && !query.quiet
    const shown = data?.comments.length ?? 0

    const reload = () => setQuery((q) => ({ ...q, quiet: false }))
    const refresh = () => setQuery((q) => ({ ...q, limit: Math.min(MAX, Math.max(q.limit, shown)), quiet: Boolean(data) && !loading }))

    /** Changes one thread; `add` opens it if it isn't open. */
    const setThread = (id, fields, add = false) =>
        setData((d) => (d && (add || d.threads[id]) ? { ...d, threads: { ...d.threads, [id]: { replies: null, ...d.threads[id], ...fields } } } : d))

    /** Open a comment's replies, or load them again: the current ones stay meanwhile, also if that fails. */
    const openThread = async (id) => {
        const before = changes.current
        const since = []
        arrivedReplies.current.set(id, since)
        setThread(id, { loading: true, error: null }, true)
        let result, count
        try {
            const body = await fetchReplies(id)
            const replies = since.reduce((list, payload) => applyToReplies(list, id, payload, posted.current), body.replies)
            result = { replies, capped: body.total > body.replies.length }
            count = body.total + replies.length - body.replies.length
        } catch (error) {
            result = { error }
        }
        if (arrivedReplies.current.get(id) !== since) return // closed, or loading again
        if (!result.error && changes.current !== before) return openThread(id) // as above: this answer may lack a change
        arrivedReplies.current.delete(id)
        setThread(id, { ...result, loading: false })
        if (result.error) return
        const counted = (list) => list.map((c) => (c.id === id ? { ...c, reply_count: count } : c))
        setData((d) => ({ ...d, top: counted(d.top), comments: counted(d.comments) }))
    }

    const closeThread = (id) => {
        arrivedReplies.current.delete(id)
        setData((d) => {
            const { [id]: _, ...threads } = d.threads
            return { ...d, threads }
        })
    }

    const refreshAll = () => {
        refresh()
        for (const id of Object.keys(data?.threads ?? {})) openThread(Number(id))
    }

    useRealtimeChannel(
        supabase,
        userId ? `comments:${matchId}` : null,
        [
            { event: 'INSERT', table: 'match_comments', filter: `external_match_id=eq.${matchId}` },
            { event: 'UPDATE', table: 'match_comments', filter: `external_match_id=eq.${matchId}` },
            { event: 'DELETE', table: 'match_comments' }, // can't be filtered: it carries only the id
        ],
        (payload) => {
            arrived.current?.push(payload)
            for (const since of arrivedReplies.current.values()) since.push(payload)
            setData((d) => d && applyChange(d, payload, posted.current))
            if (data && !arrived.current && needsReload(data, payload)) refresh()
        },
        refreshAll,
    )

    const onVisible = useRef(null)
    useEffect(() => {
        onVisible.current = refreshAll
    })
    useEffect(() => {
        const listener = () => document.visibilityState === 'visible' && onVisible.current()
        document.addEventListener('visibilitychange', listener)
        return () => document.removeEventListener('visibilitychange', listener)
    }, [])

    const change = (update) => {
        changes.current += 1
        setData((d) => d && { ...d, ...update(d) })
    }

    const patch = (id, fields) => {
        const apply = (list) => list.map((c) => (c.id === id ? { ...c, ...(typeof fields === 'function' ? fields(c) : fields) } : c))
        const threads = (d) => Object.fromEntries(Object.entries(d.threads).map(([key, t]) => [key, { ...t, replies: t.replies && apply(t.replies) }]))
        change((d) => ({ top: apply(d.top), comments: apply(d.comments), threads: threads(d) }))
    }

    const top = data ? topComments([...data.top, ...data.comments]) : []

    /** Post or edit. Refused with 403: the user was muted meanwhile, and the list says until when. */
    const send = (request) =>
        request.catch((error) => {
            if (error?.status === 403) refresh()
            throw error
        })

    const post = async (body) => {
        const saved = await send(postComment(matchId, body))
        posted.current.add(saved.id)
        // Realtime may have brought it already, without saying that it is the user's own.
        change((d) => ({ comments: [saved, ...d.comments.filter((c) => c.id !== saved.id)], total: d.total + (isKnown(d, saved.id) ? 0 : 1) }))
        if (!data) reload()
        return saved
    }

    /** Answer a comment or a reply. Its thread opens, or loads again, with the new reply in it. */
    const reply = async (id, body) => {
        const saved = await send(postComment(matchId, body, id))
        posted.current.add(saved.id)
        const parent = saved.parent_id
        change(({ threads }) => {
            const replies = threads[parent]?.replies
            if (!replies) return {} // closed
            // As above: it may be there already.
            const others = replies.filter((r) => r.id !== saved.id)
            return { threads: { ...threads, [parent]: { ...threads[parent], replies: [...others, saved].sort((a, b) => a.id - b.id) } } }
        })
        openThread(parent)
        return saved
    }

    const edit = async (id, body) => {
        patch(id, await send(editComment(id, body)))
    }

    /** Shown at once, and taken back if the server refuses. Ignored while the last press is on its way. */
    const toggleLike = async ({ id, liked_by_me, like_count }) => {
        if (liking.current.has(id)) return
        liking.current.add(id)
        const like = !liked_by_me
        patch(id, { liked_by_me: like, like_count: Math.max(0, like_count + (like ? 1 : -1)), likes_before: like_count })
        try {
            const saved = await (like ? likeComment(id) : unlikeComment(id))
            patch(id, { ...saved, likes_before: undefined })
        } catch (error) {
            patch(id, (c) => ({ liked_by_me, like_count: c.likes_before ?? like_count, likes_before: undefined })) // others' likes stay
            throw error
        } finally {
            liking.current.delete(id)
        }
    }

    const report = async (id) => {
        await reportComment(id)
        setReported((ids) => new Set(ids).add(id))
    }

    /** `asAdmin`: anyone's comment, not only the user's own. */
    const remove = async (id, asAdmin = false) => {
        try {
            await (asAdmin ? removeComment(id) : deleteComment(id))
        } catch (error) {
            if (error?.status !== 404) throw error // 404: already deleted, e.g. in another tab
        }
        change((d) => applyChange(d, { eventType: 'DELETE', old: { id } }))
        if (more && top.some((c) => c.id === id)) reload() // the next most liked may not be loaded
    }

    /**
     * A moderator muted (`mute`: { id, muted_until }) or unmuted (null) the author of this comment. It shows here at once.
     * Only the server knows which other comments are by the same person, so the list and the open threads load again.
     */
    const authorMuted = (id, mute) => {
        patch(id, { author_mute: mute })
        refreshAll()
    }

    const more = Boolean(data) && data.comments.length < data.total
    return {
        top,
        comments: data?.comments ?? null,
        total: data?.total ?? null,
        canModerate: data?.canModerate ?? false,
        mutedUntil: data?.mutedUntil ?? null,
        threads: data?.threads ?? {},
        openThread,
        closeThread,
        loading,
        error: loading ? null : done.error,
        sort: query.sort,
        setSort: (sort) => setQuery({ sort, limit: PAGE }),
        hasMore: more && query.limit < MAX,
        capped: more && query.limit >= MAX,
        showMore: () => setQuery((q) => ({ ...q, limit: Math.min(MAX, Math.max(q.limit, shown) + PAGE), quiet: false })),
        showAll: () => setQuery((q) => ({ ...q, limit: MAX, quiet: false })),
        reload,
        post,
        reply,
        edit,
        toggleLike,
        reported,
        report,
        remove,
        authorMuted,
    }
}
