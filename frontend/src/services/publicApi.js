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
