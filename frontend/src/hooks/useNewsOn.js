import { fetchStatus } from '../services/publicApi'
import { useApi } from './useApi'

/** Whether an admin has switched News on; null until that is known. */
export function useNewsOn() {
    const { data, error } = useApi('status', () => fetchStatus())
    return data || error ? Boolean(data?.news) : null
}
