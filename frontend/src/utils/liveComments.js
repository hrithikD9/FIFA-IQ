import { byLikes, topComments } from './comments'

// Realtime changes to a match's comments. The data is { sort, top, comments, total, threads }:
// `comments` is the list on the page, `top` holds others we know of, for the "Top fan comments"
// strip. `threads` are the open ones, by the id of their comment: { replies, ... }, null until
// they have loaded. The rest is about top-level comments only.

const FIELDS = [
    'id', 'parent_id', 'body', 'author_name', 'author_avatar', 'author_club_id', 'fan_team_id', 'like_count', 'reply_count', 'created_at', 'edited_at',
]

/** The fields we show. Realtime leaves out long texts that didn't change. */
const pick = (row) => Object.fromEntries(FIELDS.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]))

/** Realtime doesn't say whose comment it is. `mine`: the ids posted in this tab; for others the next load says it. */
const added = (row, mine) => ({ ...pick(row), is_mine: mine.has(row.id), liked_by_me: false })

const changed = (before, row) => {
    const comment = { ...before, ...pick(row) }
    // Realtime counts the replies this user can't see too.
    comment.reply_count = Math.max(0, row.reply_count - (before.replies_left_out ?? 0))
    // Our own like is on its way: what to go back to if it is refused.
    if (before.likes_before !== undefined) comment.likes_before = comment.like_count
    return comment
}

const find = (data, id) => [...data.comments, ...data.top].find((c) => c.id === id)

export const isKnown = (data, id) => Boolean(find(data, id))

/** The list with `comment` in its place. Left out if that is among those not loaded yet ("Show more"). */
const place = ({ sort, comments, total }, comment) => {
    const others = comments.filter((c) => c.id !== comment.id)
    const at = others.findIndex((c) => (sort === 'liked' ? byLikes(comment, c) < 0 : comment.id > c.id))
    if (at >= 0) return [...others.slice(0, at), comment, ...others.slice(at)]
    const listed = others.length < comments.length
    return listed || comments.length >= total ? [...others, comment] : others
}

/** The replies to comment `parentId`, oldest first, after one Realtime change. `mine`: as above. */
export const applyToReplies = (replies, parentId, { eventType, new: row, old }, mine) => {
    if (eventType === 'INSERT') {
        if (row?.parent_id !== parentId || replies.some((r) => r.id === row.id)) return replies
        return [...replies, added(row, mine)].sort((a, b) => a.id - b.id)
    }
    const before = replies.find((r) => r.id === (eventType === 'DELETE' ? old : row)?.id)
    if (!before) return replies
    return eventType === 'DELETE' ? replies.filter((r) => r !== before) : replies.map((r) => (r === before ? changed(r, row) : r))
}

const applyToThreads = (data, payload, mine) => {
    for (const [key, thread] of Object.entries(data.threads ?? {})) {
        const parentId = Number(key)
        const replies = thread.replies && applyToReplies(thread.replies, parentId, payload, mine)
        if (replies === thread.replies) continue
        const next = { ...data, threads: { ...data.threads, [key]: { ...thread, replies } } }
        if (payload.eventType !== 'DELETE') return next
        // The comment's own update, with the new count, comes right after; this is for when Realtime is off.
        const less = (list) => list.map((c) => (c.id === parentId ? { ...c, reply_count: Math.max(0, c.reply_count - 1) } : c))
        return { ...next, top: less(data.top), comments: less(data.comments) }
    }
    return data
}

/** The data after one Realtime change. Changes seen before, and to comments we don't have, change nothing. */
export const applyChange = (data, payload, mine) => {
    const { eventType, new: row, old } = payload
    if (row?.parent_id || (eventType === 'DELETE' && !isKnown(data, old?.id))) return applyToThreads(data, payload, mine)
    if (eventType === 'INSERT') {
        if (!row?.id || isKnown(data, row.id)) return data
        const comment = added(row, mine)
        return { ...data, top: [...data.top, comment], comments: place(data, comment), total: data.total + 1 }
    }
    if (eventType === 'UPDATE') {
        const before = row?.id && find(data, row.id)
        if (!before) return data
        const comment = changed(before, row)
        return { ...data, top: data.top.map((c) => (c.id === row.id ? comment : c)), comments: place(data, comment) }
    }
    if (eventType === 'DELETE') {
        const others = (list) => list.filter((c) => c.id !== old.id)
        const { [old.id]: _, ...threads } = data.threads ?? {}
        return { ...data, threads, top: others(data.top), comments: others(data.comments), total: Math.max(0, data.total - 1) }
    }
    return data
}

/**
 * Whether only the server knows what to show after this change: one of the top two is gone and
 * the next may not be loaded, or likes moved a comment we don't have into view (Realtime
 * doesn't say whether the user likes it).
 */
export const needsReload = (data, { eventType, new: row, old }) => {
    const top = topComments([...data.top, ...data.comments])
    if (eventType === 'DELETE') return data.comments.length < data.total && top.some((c) => c.id === old?.id)
    if (eventType !== 'UPDATE' || !row?.id || row.parent_id || isKnown(data, row.id)) return false
    const last = [top.at(-1), data.sort === 'liked' && data.comments.at(-1)].filter(Boolean)
    return last.some((c) => byLikes(row, c) < 0)
}
