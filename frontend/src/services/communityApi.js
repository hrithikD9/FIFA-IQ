import { authenticatedFetch } from './api'

// Community (chat rooms). Every request answers 404 to people who may not see it.

/** { rooms, requests, left_out }: General, the user's rooms, their favourite club's, and rooms with members; and their own open requests, { id, name, created_at }; and the emoji that can't be a reaction. Each room has its number of `unread` messages, 10 for more than 9, `typing`: whether to call sendTyping, `mentions`: whether people can be mentioned, and `you`: the user's own key in live messages there. Asking also counts the user as online for two minutes. */
export const fetchRooms = () => authenticatedFetch('/community')

/** { rooms }: up to 20 club rooms by name. An `id` of null: the club has no room yet, see openClubRoom. */
export const searchRooms = (text, signal) => authenticatedFetch(`/community?search=${encodeURIComponent(text)}`, { signal })

/** The room of a club in our team list. It is made if it isn't there yet; nobody joins it. */
export const openClubRoom = (clubId) => authenticatedFetch(`/community/clubs/${clubId}`, { method: 'POST' })

/** Ask for a room for a club: { request, rooms }. If the club has a room already, `request` is null and `rooms` has it, as in searchRooms. */
export const requestRoom = (name) => authenticatedFetch('/community/requests', { method: 'POST', body: JSON.stringify({ name }) })

export const takeRequestBack = (id) => authenticatedFetch(`/community/requests/${id}`, { method: 'DELETE' })

/**
 * { invitation, match_invitation, talking, hello, unread, unread_room }, for a page that opens. `match_invitation`: { room_id, name, kickoff, home, away }, or null. `invitation`: the open one to the room of this club, as { club, leave }: `leave` has the
 * user's 3 rooms if they must leave one to join. `picked`: they chose the club just now. `talking`: as in fetchUnread. `hello`: { room_id, name, others } at most once a day.
 * `unread` and `unread_room`: as in fetchUnread.
 * Doesn't count the user as online.
 */
export const fetchInvitation = (clubId, picked, talking) => {
    const params = new URLSearchParams({ ...(clubId != null && { club_id: clubId }), ...(picked && { picked: true }), ...(talking && { talking: true }) })
    return authenticatedFetch(`/community/invitation?${params}`)
}

/** "join" returns the { room }, after leaving the room `leave` if there is one; "not_now" { room: null }. */
export const answerInvitation = (clubId, answer, leave) => authenticatedFetch('/community/invitation', { method: 'PUT', body: JSON.stringify({ club_id: clubId, answer, leave }) })

/** The answer to an invitation to a match room: "join" or "not_now". Opening the room is the same as "join". */
export const answerMatchInvitation = (roomId, answer) => authenticatedFetch(`/community/rooms/${roomId}/invitation`, { method: 'PUT', body: JSON.stringify({ answer }) })

/** { unread, unread_room, talking }: how many messages in General, opened match rooms and their club rooms the user hasn't read, and the room if they are all in one. For a page that is
 * open already. `talking`: with it, General and those of their club rooms where others have written since this was last asked for, as
 * { room_id, name }. */
export const fetchUnread = (talking) => authenticatedFetch(`/community/unread${talking ? '?talking=true' : ''}`)

/** The user has seen this room up to this message, on all their devices. Also when the page is being closed. */
export const markRead = (roomId, messageId) => authenticatedFetch(`/community/rooms/${roomId}/read`, { method: 'PUT', body: JSON.stringify({ message_id: messageId }), keepalive: true })

/** Join a club room, at most 3. */
export const joinRoom = (id) => authenticatedFetch(`/community/rooms/${id}/membership`, { method: 'PUT' })

export const leaveRoom = (id) => authenticatedFetch(`/community/rooms/${id}/membership`, { method: 'DELETE' })

/** { room, messages, more, muted_until }: the latest messages, or those before the message `before`, newest first. Moderators also get each `author_mute`. */
export const fetchMessages = (roomId, before) => authenticatedFetch(`/community/rooms/${roomId}/messages${before ? `?before=${before}` : ''}`)

/** `mentions`: the keys of the people it mentions, see utils/mentions.js. */
export const postMessage = (roomId, body, mentions = []) =>
    authenticatedFetch(`/community/rooms/${roomId}/messages`, { method: 'POST', body: JSON.stringify({ body, ...(mentions.length && { mentions }) }) })

/** { people }: who the user can mention in this room, as { key, name, avatar, club_id }: others who wrote there in the last 30 days, the latest first. */
export const fetchPeople = (roomId) => authenticatedFetch(`/community/rooms/${roomId}/people`)

/** The user is typing in this room. Nothing is stored. */
export const sendTyping = (roomId) => authenticatedFetch(`/community/rooms/${roomId}/typing`, { method: 'POST' })

export const deleteMessage = (id) => authenticatedFetch(`/community/messages/${id}`, { method: 'DELETE' })

// One reaction to each of other people's messages: a new one replaces the one before. `emoji`: one of REACTIONS in components/community/reactionList.js, or any other emoji itself. Both answer { id, reactions }.
const reaction = (method) => (id, emoji) => authenticatedFetch(`/community/messages/${id}/reactions/${encodeURIComponent(emoji)}`, { method })
export const addReaction = reaction('PUT')
export const removeReaction = reaction('DELETE')

/** Report someone else's message to the moderators. */
export const reportMessage = (id) => authenticatedFetch(`/community/messages/${id}/report`, { method: 'POST' })

/** Admins only: { visible_to, switches, people, rooms }. `switches`: see setCommunitySwitch. `people`: how many can see Community, for each choice of who can. */
export const fetchCommunity = (signal) => authenticatedFetch('/admin/community', { signal })

/** Admins only: { teams }: the clubs a match room can be made for. */
export const fetchMatchTeams = (signal) => authenticatedFetch('/admin/community/match-teams', { signal })

/** Admins only: { match, answered }: the next match between two clubs, as { match_id, kickoff, time_known, competition, home_id, away_id }, or null. `answered`: false if the football data didn't answer. */
export const fetchNextMatch = (homeId, awayId, signal) => authenticatedFetch(`/admin/community/next-match?home_id=${homeId}&away_id=${awayId}`, { signal })

/** Admins only: make a match room, with the `match_id` from fetchNextMatch or a `kickoff`. Returns { room_id }. */
export const createMatchRoom = (homeId, awayId, when) => authenticatedFetch('/admin/community/match-rooms', { method: 'POST', body: JSON.stringify({ home_id: homeId, away_id: awayId, ...when }) })

/** Admins only: delete a match room that was made by mistake. */
export const deleteMatchRoom = (id) => authenticatedFetch(`/admin/community/match-rooms/${id}`, { method: 'DELETE' })

/** Admins only: who can see Community: "admins", "moderators" (and admins) or "everyone". */
export const setCommunityVisibility = (visibleTo) => authenticatedFetch('/admin/community', { method: 'PUT', body: JSON.stringify({ visible_to: visibleTo }) })

/** Admins only: switch a part of Community on or off for everyone: "talking" (the alert), "typing" or "mentions". */
export const setCommunitySwitch = (name, on) => authenticatedFetch('/admin/community', { method: 'PUT', body: JSON.stringify({ [name]: on }) })

/** Admins only: { requests }: each club that people ask a room for, those wanted by most first. */
export const fetchCommunityRequests = (signal) => authenticatedFetch('/admin/community/requests', { signal })

/** Admins only: "approved" or "declined", for everyone who asks for the club with this `key`. `name`: what the new room is called. */
export const decideRequest = (key, decision, name) => authenticatedFetch('/admin/community/requests', { method: 'PUT', body: JSON.stringify({ key, decision, name }) })

/** Moderators only: { messages }, the hidden ones first, then the latest reported. */
export const fetchReportedMessages = (signal) => authenticatedFetch('/admin/community/reported', { signal })

/** Moderators only: delete someone else's message. */
export const removeMessage = (id) => authenticatedFetch(`/admin/community/messages/${id}`, { method: 'DELETE' })

/** Moderators only: keep a message. Clears its reports, and shows it again if it was hidden. */
export const clearMessageReports = (id) => authenticatedFetch(`/admin/community/messages/${id}/reports`, { method: 'DELETE' })

/** Moderators only: stop the message's author from writing for this many hours, here and in the comments. Returns { id, muted_until }. */
export const muteMessageAuthor = (id, hours) => authenticatedFetch(`/admin/community/messages/${id}/mute`, { method: 'PUT', body: JSON.stringify({ hours }) })

/** Moderators only: make a room "read_only" or "open" again. "closed", and opening a closed room, only by admins. */
export const setRoomState = (id, state) => authenticatedFetch(`/admin/community/rooms/${id}/state`, { method: 'PUT', body: JSON.stringify({ state }) })
