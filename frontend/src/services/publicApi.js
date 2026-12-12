import { API_BASE_URL, ApiError } from './api'

// Endpoints open to visitors who are not signed in (homepage, football history).

const getPublic = async (path, signal) => {
    const response = await fetch(`${API_BASE_URL}${path}`, { signal })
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
