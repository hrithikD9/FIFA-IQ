import { API_BASE_URL, ApiError } from './api'

// Endpoints open to visitors who are not signed in (homepage, football history, legends).

const getPublic = async (path, signal, options = {}) => {
    const response = await fetch(`${API_BASE_URL}${path}`, { signal, ...options })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new ApiError(body?.detail || `Request failed (${response.status}).`, response.status, body)
    return body
}

/** Active model, how it was tested and a worked example. */
export const fetchModelSummary = (signal) => getPublic('/predictions/summary', signal)

/** Every men's World Cup with hosts, champion, final and goals per match. */
export const fetchWorldCups = (signal) => getPublic('/history/world-cups', signal)

/** Featured club, the week's biggest matches and top scorers (parts may be null). */
export const fetchHomeHighlights = (signal) => getPublic('/home/highlights', signal)

/** Milestones, World Cup balls, stadiums and further reading (Wikipedia / Wikimedia Commons). */
export const fetchHistoryShowcase = (signal) => getPublic('/history/showcase', signal)

/** Memorable international matches played on this date (MM-DD) in past years. */
export const fetchOnThisDay = (monthDay, signal) =>
    getPublic(`/history/on-this-day?date=${encodeURIComponent(monthDay)}`, signal)

/** { demo }: true when the backend serves the frozen demo snapshot (DEMO_MODE=1). */
export const fetchStatus = (signal) => getPublic('/status', signal)

/**
 * One page (12) of the Hall of Fame: { items, total, page, page_size, has_more, filters }.
 * `filters`: { q, era, continent, nation, position, club }; empty values are left out.
 */
export const fetchLegends = (filters, page, signal) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
    if (page > 1) params.set('page', String(page))
    const query = params.toString()
    return getPublic(`/legends${query ? `?${query}` : ''}`, signal)
}

/** One legend with everything the detail page shows (404 if there is none). */
export const fetchLegend = (id, signal) => getPublic(`/legends/${encodeURIComponent(id)}`, signal)

/** The links in the weekly email: `what` is 'off', 'monthly' or 'back'. Returns { frequency } (404: nobody has this token). */
export const changeWeeklyEmail = (token, what) =>
    getPublic('/email/link', undefined, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, what }) })
