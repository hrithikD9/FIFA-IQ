import { useEffect, useRef, useState } from 'react'
import { deleteComment, editComment, fetchComments, likeComment, postComment, removeComment, reportComment, unlikeComment } from '../services/commentsApi'
import { topComments } from '../utils/comments'

const PAGE = 20
const MAX = 200 // the most the server returns at once

/**
 * A match's comments: the list in the chosen order, the two most liked (`top`), and the user's
 * own changes to them. `comments` is null until the first load. While a new order or more
 * comments load, the current ones stay. The changes throw when the server refuses.
 */
export function useMatchComments(matchId) {
    const [query, setQuery] = useState({ sort: 'newest', limit: PAGE })
    const [data, setData] = useState(null)
    const [done, setDone] = useState({ query: null, error: null }) // the last finished load
    const [reported, setReported] = useState(() => new Set()) // ids; the server doesn't say which were reported before
    const changes = useRef(0) // the user's own changes so far
    const liking = useRef(new Set()) // ids with a like or unlike on its way

    useEffect(() => {
        const controller = new AbortController()
        const before = changes.current
        fetchComments(matchId, query, controller.signal).then(
            (body) => {
                if (controller.signal.aborted) return
                // Changed while loading: this answer may lack it, so ask again.
                if (changes.current !== before) return setQuery((q) => ({ ...q }))
                setData({ top: body.top, comments: body.comments, total: body.total })
                setDone({ query, error: null })
            },
            (error) => {
                if (!controller.signal.aborted) setDone({ query, error })
            },
        )
        return () => controller.abort()
    }, [matchId, query])

    const reload = () => setQuery((q) => ({ ...q }))

    const change = (update) => {
        changes.current += 1
        setData((d) => d && { ...d, ...update(d) })
    }

    const patch = (id, fields) => {
        const apply = (list) => list.map((c) => (c.id === id ? { ...c, ...fields } : c))
        change((d) => ({ top: apply(d.top), comments: apply(d.comments) }))
    }

    const top = data ? topComments([...data.top, ...data.comments]) : []

    const post = async (body) => {
        const saved = await postComment(matchId, body)
        change((d) => ({ comments: [saved, ...d.comments], total: d.total + 1 }))
        if (!data) reload()
        return saved
    }

    const edit = async (id, body) => {
        patch(id, await editComment(id, body))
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
            patch(id, { liked_by_me, like_count, likes_before: undefined })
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
        const others = (list) => list.filter((c) => c.id !== id)
        change((d) => ({ top: others(d.top), comments: others(d.comments), total: Math.max(0, d.total - 1) }))
        if (more && top.some((c) => c.id === id)) reload() // the next most liked may not be loaded
    }

    const more = Boolean(data) && data.comments.length < data.total
    return {
        top,
        comments: data?.comments ?? null,
        total: data?.total ?? null,
        loading: done.query !== query,
        error: done.query === query ? done.error : null,
        sort: query.sort,
        setSort: (sort) => setQuery({ sort, limit: PAGE }),
        hasMore: more && query.limit < MAX,
        capped: more && query.limit >= MAX,
        showMore: () => setQuery((q) => ({ ...q, limit: q.limit + PAGE })),
        reload,
        post,
        edit,
        toggleLike,
        reported,
        report,
        remove,
    }
}
