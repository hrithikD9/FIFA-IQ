import { authenticatedFetch } from './api'

// Community (chat rooms). Every request answers 404 to people who may not see it.

/** { rooms }: General, the user's rooms, their favourite club's, and rooms with members. Asking also counts the user as online for two minutes. */
export const fetchRooms = () => authenticatedFetch('/community')

/** { rooms }: up to 20 club rooms by name. An `id` of null: the club has no room yet, see openClubRoom. */
export const searchRooms = (text, signal) => authenticatedFetch(`/community?search=${encodeURIComponent(text)}`, { signal })

/** The room of a club in our team list. It is made if it isn't there yet; nobody joins it. */
export const openClubRoom = (clubId) => authenticatedFetch(`/community/clubs/${clubId}`, { method: 'POST' })

/** Join a club room, at most 3. */
export const joinRoom = (id) => authenticatedFetch(`/community/rooms/${id}/membership`, { method: 'PUT' })

export const leaveRoom = (id) => authenticatedFetch(`/community/rooms/${id}/membership`, { method: 'DELETE' })

/** { room, messages, more, muted_until }: the latest messages, or those before the message `before`, newest first. */
export const fetchMessages = (roomId, before) => authenticatedFetch(`/community/rooms/${roomId}/messages${before ? `?before=${before}` : ''}`)

export const postMessage = (roomId, body) => authenticatedFetch(`/community/rooms/${roomId}/messages`, { method: 'POST', body: JSON.stringify({ body }) })

export const deleteMessage = (id) => authenticatedFetch(`/community/messages/${id}`, { method: 'DELETE' })

// Reactions to other people's messages; `emoji` is a key of REACTIONS in components/community/reactionList.js. Both answer { id, reactions }.
const reaction = (method) => (id, emoji) => authenticatedFetch(`/community/messages/${id}/reactions/${emoji}`, { method })
export const addReaction = reaction('PUT')
export const removeReaction = reaction('DELETE')

/** Report someone else's message to the moderators. */
export const reportMessage = (id) => authenticatedFetch(`/community/messages/${id}/report`, { method: 'POST' })
