import { authenticatedFetch } from './api'

// Fan cards (backend/app/services/fans.py). A card never has a user id.

/** The card of a comment's or reply's author. */
export const fetchAuthorCard = (commentId, signal) => authenticatedFetch(`/comments/${commentId}/author`, { signal })

/** The card of someone on the leaderboard, by the row's `public_id`. */
export const fetchFanCard = (publicId, signal) => authenticatedFetch(`/fans/${publicId}`, { signal })

/** The card of a Community message's author, or of the person in its n-th `mention`. */
export const fetchMessageAuthorCard = (messageId, mention, signal) => authenticatedFetch(`/community/messages/${messageId}/author${mention ? `?mention=${mention}` : ''}`, { signal })
