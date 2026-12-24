import { byLikes, topComments } from './comments'

// Realtime changes to a match's comments. The data is { sort, top, comments, total }: `comments`
// is the list on the page, `top` holds others we know of, for the "Top fan comments" strip.

const FIELDS = ['id', 'body', 'author_name', 'author_avatar', 'fan_team_id', 'like_count', 'created_at', 'edited_at']

/** The row without `user_id`. Realtime leaves out long texts that didn't change. */
const pick = (row) => Object.fromEntries(FIELDS.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]))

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

/** The data after one Realtime change. Changes seen before, and to comments we don't have, change nothing. */
export const applyChange = (data, { eventType, new: row, old }, userId) => {
    if (eventType === 'INSERT') {
        if (!row?.id || isKnown(data, row.id)) return data
        const comment = { ...pick(row), is_mine: row.user_id === userId, liked_by_me: false }
        return { ...data, top: [...data.top, comment], comments: place(data, comment), total: data.total + 1 }
    }
    if (eventType === 'UPDATE') {
        const before = row?.id && find(data, row.id)
        if (!before) return data
        const comment = { ...before, ...pick(row) }
        // Our own like is on its way: what to go back to if it is refused.
        if (before.likes_before !== undefined) comment.likes_before = comment.like_count
        return { ...data, top: data.top.map((c) => (c.id === row.id ? comment : c)), comments: place(data, comment) }
    }
    if (eventType === 'DELETE') {
        if (!old?.id || !isKnown(data, old.id)) return data
        const others = (list) => list.filter((c) => c.id !== old.id)
        return { ...data, top: others(data.top), comments: others(data.comments), total: Math.max(0, data.total - 1) }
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
    if (eventType !== 'UPDATE' || !row?.id || isKnown(data, row.id)) return false
    const last = [top.at(-1), data.sort === 'liked' && data.comments.at(-1)].filter(Boolean)
    return last.some((c) => byLikes(row, c) < 0)
}
