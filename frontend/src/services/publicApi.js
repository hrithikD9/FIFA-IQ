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

let status = null // { at, answer }: several parts of a page ask for it at once
const STATUS_MS = 60_000

/** { demo, news }: `demo` when the backend serves the frozen demo snapshot (DEMO_MODE=1), `news` while News is switched on. One request a minute. */
export const fetchStatus = () => {
    if (!status || Date.now() - status.at > STATUS_MS) {
        const mine = { at: Date.now(), answer: getPublic('/status') }
        status = mine
        mine.answer.catch(() => status === mine && forgetStatus())
    }
    return status.answer
}

/** After an admin has changed something in it. */
export const forgetStatus = () => {
    status = null
}

const newsQuery = (values) => {
    const params = new URLSearchParams(Object.entries(values).filter(([, value]) => value))
    return params.size ? `?${params}` : ''
}

/** The homepage's tiles: { match, transfers, injuries: headlines, club: { id, name, yours, items }, community: rooms }. `club`: the reader's own, or nothing. */
export const fetchHomeNews = (club, signal) => getPublic(`/news/home${newsQuery({ club })}`, signal)

/** 20 headlines: { items, more, club, trending (page 1 only) }. `show`: all, club, transfers, matches or injuries. */
export const fetchNews = (show, club, page, signal) => getPublic(`/news${newsQuery({ show: show !== 'all' && show, club, page: page > 1 && page })}`, signal)

/** The headlines about one club: { items, more }. The first has its summary. */
export const fetchClubNews = (club, page, signal) => getPublic(`/news/clubs/${club}${newsQuery({ page: page > 1 && page })}`, signal)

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
