import { authenticatedFetch } from './api'

// Dashboard data. Errors propagate as ApiError so pages can show retry states.

export const fetchMyPredictions = (signal) => authenticatedFetch('/predictions/history', { signal })

export const fetchAdminOverview = (signal) => authenticatedFetch('/admin/overview', { signal })

export const fetchAdminUsers = (signal) => authenticatedFetch('/admin/users', { signal })

export const fetchApiUsage = (signal) => authenticatedFetch('/admin/api-usage', { signal })

export const fetchAdminJobs = (signal) => authenticatedFetch('/admin/jobs', { signal })

export const fetchAdminLeague = (signal) => authenticatedFetch('/admin/league', { signal })

/** { entries }: the latest 200 moderation actions, newest first. */
export const fetchModerationLog = (signal) => authenticatedFetch('/admin/moderation-log', { signal })
