import { authenticatedFetch } from './api'

// Dashboard data. Errors propagate as ApiError so pages can show retry states.

export const fetchMyPredictions = (signal) => authenticatedFetch('/predictions/history', { signal })

export const fetchAdminOverview = (signal) => authenticatedFetch('/admin/overview', { signal })

export const fetchAdminUsers = (signal) => authenticatedFetch('/admin/users', { signal })

export const fetchApiUsage = (signal) => authenticatedFetch('/admin/api-usage', { signal })

export const fetchAdminJobs = (signal) => authenticatedFetch('/admin/jobs', { signal })

/** Alerts for goals, red cards and countdowns on or off for everyone. */
export const setLiveAlerts = (on) => authenticatedFetch('/admin/live-alerts', { method: 'PUT', body: JSON.stringify({ on }) })

/** Notifications on phones and computers: { ready, settings, limits, people, devices, sent, failed, problem, problem_at }. */
export const fetchPush = (signal) => authenticatedFetch('/admin/push', { signal })

/** Any of { on, people, minutes, per_day, gap }. Returns all of them. */
export const setPush = (change) => authenticatedFetch('/admin/push', { method: 'PUT', body: JSON.stringify(change) })

export const fetchAdminLeague = (signal) => authenticatedFetch('/admin/league', { signal })

/** { entries }: the latest 200 moderation actions, newest first. */
export const fetchModerationLog = (signal) => authenticatedFetch('/admin/moderation-log', { signal })

/** Make someone a moderator (`on`) or an ordinary user again. Returns { role }. */
export const setModerator = (userId, on) => authenticatedFetch(`/admin/users/${userId}/moderator`, { method: on ? 'PUT' : 'DELETE' })

/** Send { audience: "everyone" | "moderators" | "user", user_id (only for "user"), title, message }. Returns { people, already_sent }. */
export const sendAnnouncement = (announcement) => authenticatedFetch('/admin/announcements', { method: 'POST', body: JSON.stringify(announcement) })
