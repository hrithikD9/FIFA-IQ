import { authenticatedFetch } from './api'

// The signed-in user's notifications (created by the backend notifier).

export const fetchNotifications = ({ limit = 20, unreadOnly = false } = {}, signal) =>
    authenticatedFetch(`/notifications/?limit=${limit}${unreadOnly ? '&unread_only=true' : ''}`, { signal })

export const markNotificationsRead = (ids) =>
    authenticatedFetch('/notifications/read', { method: 'POST', body: JSON.stringify(ids ? { ids } : {}) })

export const deleteNotification = (id) => authenticatedFetch(`/notifications/${id}`, { method: 'DELETE' })

export const fetchNotificationPrefs = (signal) => authenticatedFetch('/notifications/preferences', { signal })

export const updateNotificationPrefs = (prefs) =>
    authenticatedFetch('/notifications/preferences', { method: 'PUT', body: JSON.stringify({ prefs }) })

// "Notify me" matches: [{ id, kickoff, home, away, competition }], at most 20 (409). The server looks the match up itself.

export const fetchMyMatches = (signal) => authenticatedFetch('/notifications/matches', { signal })

export const addMyMatch = (id) => authenticatedFetch(`/notifications/matches/${id}`, { method: 'PUT' })

export const removeMyMatch = (id) => authenticatedFetch(`/notifications/matches/${id}`, { method: 'DELETE' })

export const sendTestNotification = () => authenticatedFetch('/notifications/test', { method: 'POST' })
