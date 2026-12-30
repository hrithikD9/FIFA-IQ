import { timeZone } from '../utils/weeklyEmail'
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

// The devices that get notifications while the site is closed.

/** { key, on, devices: [{ id, device, created_at, last_ok_at }] }. No key: the server isn't set up for it. */
export const fetchDevices = (signal) => authenticatedFetch('/notifications/devices', { signal })

/** `subscription`: a PushSubscription. Returns { id }. */
export const addDevice = (subscription, device) => {
    const { endpoint, keys } = subscription.toJSON()
    return authenticatedFetch('/notifications/devices', { method: 'POST', body: JSON.stringify({ endpoint, keys, device }) })
}

export const removeDevice = (id) => authenticatedFetch(`/notifications/devices/${id}`, { method: 'DELETE' })

export const turnDeviceOff = (endpoint) => authenticatedFetch('/notifications/devices/off', { method: 'POST', body: JSON.stringify({ endpoint }) })

export const turnAllDevicesOff = () => authenticatedFetch('/notifications/devices/all-off', { method: 'POST' })

export const testDevice = (id) => authenticatedFetch(`/notifications/devices/${id}/test`, { method: 'POST' })

// The weekly email about the favourite club.

/** { available, ask, frequency }: whether to show the setting, whether they were never asked, and 'off', 'weekly' or 'monthly'. */
export const fetchWeeklyEmail = (signal) => authenticatedFetch('/email', { signal })

/** `place`: where they chose it, 'dashboard', 'welcome' or 'settings'. Returns { frequency }. */
export const saveWeeklyEmail = (frequency, place) =>
    authenticatedFetch('/email', { method: 'PUT', body: JSON.stringify({ frequency, place, time_zone: timeZone() }) })
