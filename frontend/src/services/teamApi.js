const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api/v1'

// Clubs (top five leagues, featured club first) and national teams for picking
// favourites at signup. Public: new users choose before they have signed in.
export async function fetchTeams({ signal } = {}) {
    const response = await fetch(`${API_BASE_URL}/teams/catalog`, { signal })
    const data = await response.json().catch(() => null)

    if (!response.ok) {
        throw new Error(data?.detail || `Failed to load teams (${response.status}).`)
    }

    return Array.isArray(data) ? data : []
}
// Players of a catalogue club, for choosing players to follow at signup (public).
export async function fetchCatalogSquad(teamId, { signal } = {}) {
    const response = await fetch(`${API_BASE_URL}/teams/catalog/${teamId}/squad`, { signal })
    const data = await response.json().catch(() => null)
    if (!response.ok) throw new Error(data?.detail || `Failed to load players (${response.status}).`)
    return Array.isArray(data) ? data : []
}
