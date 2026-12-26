import { authenticatedFetch } from './api'

// Match comments. The backend checks the words, the length and how often someone posts.

/** { top, comments, total, can_moderate, muted_until }: the first `limit` comments, `sort` is "newest" or "liked". Moderators also get each `author_mute`. */
export const fetchComments = (matchId, { sort, limit }, signal) =>
    authenticatedFetch(`/comments/matches/${matchId}?sort=${sort}&limit=${limit}`, { signal })

/** { replies, total }: the latest replies to a comment, oldest first. */
export const fetchReplies = (id) => authenticatedFetch(`/comments/${id}/replies`)

/** `replyTo`: the id of the comment or reply this answers. */
export const postComment = (matchId, body, replyTo) =>
    authenticatedFetch(`/comments/matches/${matchId}`, { method: 'POST', body: JSON.stringify({ body, reply_to: replyTo }) })

export const editComment = (id, body) => authenticatedFetch(`/comments/${id}`, { method: 'PATCH', body: JSON.stringify({ body }) })

export const deleteComment = (id) => authenticatedFetch(`/comments/${id}`, { method: 'DELETE' })

/** Like or unlike someone else's comment. Both return { id, like_count, liked_by_me }. */
export const likeComment = (id) => authenticatedFetch(`/comments/${id}/like`, { method: 'PUT' })

export const unlikeComment = (id) => authenticatedFetch(`/comments/${id}/like`, { method: 'DELETE' })

export const reportComment = (id) => authenticatedFetch(`/comments/${id}/report`, { method: 'POST' })

/** Show the favourite club the user has now on their earlier comments too. */
export const updateMyClub = () => authenticatedFetch('/comments/my-club', { method: 'PUT' })

/** Admins only: { comments }, the hidden ones first, then the latest reported. */
export const fetchReportedComments = (signal) => authenticatedFetch('/admin/comments/reported', { signal })

/** Admins only: keep a comment. Clears its reports, and shows it again if it was hidden. */
export const clearCommentReports = (id) => authenticatedFetch(`/admin/comments/${id}/reports`, { method: 'DELETE' })

/** Admins only: delete anyone's comment. */
export const removeComment = (id) => authenticatedFetch(`/admin/comments/${id}`, { method: 'DELETE' })

/** Moderators only: stop the comment's author from commenting for this many hours. Returns { id, muted_until }. */
export const muteAuthor = (id, hours) => authenticatedFetch(`/admin/comments/${id}/mute`, { method: 'PUT', body: JSON.stringify({ hours }) })

/** Moderators only: { mutes }, the first to end first. Admins also get each `email`. */
export const fetchMutes = (signal) => authenticatedFetch('/admin/mutes', { signal })

/** Moderators only: let a mute last this many hours from now instead. Returns { id, muted_until }. */
export const changeMute = (id, hours) => authenticatedFetch(`/admin/mutes/${id}`, { method: 'PATCH', body: JSON.stringify({ hours }) })

/** Moderators only: end a mute early. */
export const endMute = (id) => authenticatedFetch(`/admin/mutes/${id}`, { method: 'DELETE' })

/** Moderators only: { profiles }, the latest hidden first. Admins also get each `email`. */
export const fetchHiddenProfiles = (signal) => authenticatedFetch('/admin/profiles/hidden', { signal })

/** Moderators only: show others a neutral name and no photo for this person. `publicId`: never the user's id. */
export const hideProfile = (publicId) => authenticatedFetch(`/admin/profiles/${publicId}/hidden`, { method: 'PUT' })

/** Moderators only: show the person's name and photo again. */
export const showProfile = (publicId) => authenticatedFetch(`/admin/profiles/${publicId}/hidden`, { method: 'DELETE' })
