import { fetchStatus } from '../services/publicApi'
import { useApi } from './useApi'

/** True when the backend runs in demo mode (football data frozen from a snapshot). */
export function useDemoMode() {
    const { data } = useApi('status', () => fetchStatus())
    return Boolean(data?.demo)
}
