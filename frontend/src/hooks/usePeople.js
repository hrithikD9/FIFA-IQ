import { useCallback, useRef, useState } from 'react'
import { fetchPeople } from '../services/communityApi'

const FRESH_MS = 60_000

/** Who can be mentioned in a room. `load` asks for them, if they weren't asked for in the last minute. Returns { people, failed, load }: `people` is null until they are there. */
export function usePeople(roomId) {
    const [state, setState] = useState({ people: null, failed: false })
    const askedAt = useRef(-Infinity)

    const load = useCallback(async () => {
        if (Date.now() - askedAt.current < FRESH_MS) return
        askedAt.current = Date.now()
        try {
            const { people } = await fetchPeople(roomId)
            setState({ people, failed: false })
        } catch {
            askedAt.current = -Infinity
            setState((s) => ({ ...s, failed: true })) // the older ones stay
        }
    }, [roomId])

    return { ...state, load }
}
