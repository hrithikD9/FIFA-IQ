import { timeZone } from '../utils/weeklyEmail'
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

/** The weekly email: { ready, sql, on, next, problem: { text, until }, weekly, monthly, unsubscribed, monday, sent, no_news, failed, unknown, day, most }. */
export const fetchWeeklyEmailPanel = (signal) => authenticatedFetch('/admin/weekly-email', { signal })

/** On or off for everyone. */
export const setWeeklyEmail = (on) => authenticatedFetch('/admin/weekly-email', { method: 'PUT', body: JSON.stringify({ on }) })

/** This week's email to the admin's own address. */
export const testWeeklyEmail = () => authenticatedFetch('/admin/weekly-email/test', { method: 'POST', body: JSON.stringify({ time_zone: timeZone() }) })

/** The same as { subject, html }. Nothing is sent. */
export const previewWeeklyEmail = () => authenticatedFetch(`/admin/weekly-email/preview?time_zone=${encodeURIComponent(timeZone())}`)

/** News: { ready, on, sources: [{ name, at, headlines, left_out, zone, problem }], shown, latest: the newest 20 headlines }. Only { ready: false } in demo mode. */
export const fetchNewsPanel = (signal) => authenticatedFetch('/admin/news', { signal })

/** On or off for everyone. */
export const setNews = (on) => authenticatedFetch('/admin/news', { method: 'PUT', body: JSON.stringify({ on }) })

/** Ask the source now. Works while News is off, too. */
export const loadNews = () => authenticatedFetch('/admin/news/load', { method: 'POST' })

/** Nobody sees this headline any more. */
export const hideHeadline = (id) => authenticatedFetch(`/admin/news/headlines/${id}/hide`, { method: 'POST' })

export const fetchAdminLeague = (signal) => authenticatedFetch('/admin/league', { signal })

/** { entries }: the latest 200 moderation actions, newest first. */
export const fetchModerationLog = (signal) => authenticatedFetch('/admin/moderation-log', { signal })

/** Make someone a moderator (`on`) or an ordinary user again. Returns { role }. */
export const setModerator = (userId, on) => authenticatedFetch(`/admin/users/${userId}/moderator`, { method: on ? 'PUT' : 'DELETE' })

/** Send { audience: "everyone" | "moderators" | "user", user_id (only for "user"), title, message }. Returns { people, already_sent }. */
export const sendAnnouncement = (announcement) => authenticatedFetch('/admin/announcements', { method: 'POST', body: JSON.stringify(announcement) })
