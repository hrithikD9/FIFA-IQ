import { authenticatedFetch } from './api'

// Match comments. The backend checks the words, the length and how often someone posts.

/** { top, comments, total }: the first `limit` comments, `sort` is "newest" or "liked". */
export const fetchComments = (matchId, { sort, limit }, signal) =>
    authenticatedFetch(`/comments/matches/${matchId}?sort=${sort}&limit=${limit}`, { signal })

export const postComment = (matchId, body) =>
    authenticatedFetch(`/comments/matches/${matchId}`, { method: 'POST', body: JSON.stringify({ body }) })

export const editComment = (id, body) => authenticatedFetch(`/comments/${id}`, { method: 'PATCH', body: JSON.stringify({ body }) })

export const deleteComment = (id) => authenticatedFetch(`/comments/${id}`, { method: 'DELETE' })
