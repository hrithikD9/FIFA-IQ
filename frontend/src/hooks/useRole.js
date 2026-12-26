import { useAuth } from '../context/useAuth'
import { fetchRole } from '../services/profileApi'
import { useApi } from './useApi'

/** The server's answer: `data` is { role, can_moderate, community }. Moderator tools and Community show from this, never from what the browser thinks. */
export function useRole() {
    const { user } = useAuth()
    return useApi(`role:${user?.id}`, (signal) => fetchRole(signal))
}
