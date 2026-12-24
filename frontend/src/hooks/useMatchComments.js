import { useEffect, useRef, useState } from 'react'
import { deleteComment, editComment, fetchComments, postComment } from '../services/commentsApi'

const PAGE = 20
const MAX = 200 // the most the server returns at once

/**
 * A match's comments: the list in the chosen order, and the user's own changes to it.
 * `comments` is null until the first load. While a new order or more comments load, the
 * current ones stay. post / edit / remove throw when the server refuses.
 */
export function useMatchComments(matchId) {
    const [query, setQuery] = useState({ sort: 'newest', limit: PAGE })
    const [data, setData] = useState(null)
    const [done, setDone] = useState({ query: null, error: null }) // the last finished load
    const changes = useRef(0) // the user's own changes so far

    useEffect(() => {
        const controller = new AbortController()
        const before = changes.current
        fetchComments(matchId, query, controller.signal).then(
            (body) => {
                if (controller.signal.aborted) return
                // Changed while loading: this answer may lack it, so ask again.
                if (changes.current !== before) return setQuery((q) => ({ ...q }))
                setData({ comments: body.comments, total: body.total })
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
        setData((d) => d && update(d))
    }

    const post = async (body) => {
        const saved = await postComment(matchId, body)
        change((d) => ({ comments: [saved, ...d.comments], total: d.total + 1 }))
        if (!data) reload()
        return saved
    }

    const edit = async (id, body) => {
        const saved = await editComment(id, body)
        change((d) => ({ ...d, comments: d.comments.map((c) => (c.id === id ? saved : c)) }))
    }

    const remove = async (id) => {
        try {
            await deleteComment(id)
        } catch (error) {
            if (error?.status !== 404) throw error // 404: already deleted, e.g. in another tab
        }
        change((d) => ({ comments: d.comments.filter((c) => c.id !== id), total: Math.max(0, d.total - 1) }))
    }

    const more = Boolean(data) && data.comments.length < data.total
    return {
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
        remove,
    }
}
