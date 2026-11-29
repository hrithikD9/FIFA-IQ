import { useAuth } from '../context/useAuth'
import { fetchCompetitions } from '../services/footballApi'
import { useApi } from './useApi'

/**
 * The club to highlight across the app: the signed-in user's favourite club,
 * else the app-wide default (FC Barcelona) from the backend.
 * Returns { teamId, name, crest, personal, label }.
 */
export function useMyClub() {
    const { user } = useAuth()
    const club = user?.favoriteClub ?? null
    const fallback = useApi(club ? null : 'competitions', (signal) => fetchCompetitions(signal))
    if (club) {
        return { teamId: club.id, name: club.name, crest: club.crest ?? null, personal: true, label: 'Your club' }
    }
    return {
        teamId: fallback.data?.featured_team_id ?? null,
        name: null,
        crest: null,
        personal: false,
        label: 'Featured club',
    }
}
