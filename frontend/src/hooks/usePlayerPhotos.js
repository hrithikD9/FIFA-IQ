import { useEffect, useRef } from 'react'
import { useApi } from './useApi'
import { fetchPlayerPhotos, fetchTeamPhotos } from '../services/footballApi'

const RETRY_MS = 25_000
const RETRIES = 4
const MAX_PLAYERS = 60

/**
 * The photo source is rate limited, so the backend may answer only some photos at
 * first (`pending` > 0). Ask again a few times, a little later.
 */
function useRetryWhilePending(key, { data, loading, reload }) {
    const tries = useRef(0)
    const pending = data?.pending ?? 0

    useEffect(() => {
        tries.current = 0
    }, [key])

    useEffect(() => {
        if (!pending || loading || tries.current >= RETRIES) return undefined
        const id = setTimeout(() => {
            tries.current += 1
            reload()
        }, RETRY_MS)
        return () => clearTimeout(id)
    }, [pending, loading, reload, data])
}

/**
 * Photo URLs by player id for any list of players: { id, name, team?, nationality?, date_of_birth? }.
 * The backend tries its cache, TheSportsDB and Wikipedia; players without a photo are left out.
 */
export function usePlayerPhotos(players) {
    const list = (players ?? [])
        .filter((p) => p?.id != null && p?.name)
        .slice(0, MAX_PLAYERS)
        .map(({ id, name, team, nationality, date_of_birth: dob }) => ({
            id,
            name,
            team: team ?? null,
            nationality: nationality ?? null,
            date_of_birth: dob ? String(dob).slice(0, 10) : null,
        }))
    const key = list.length ? `player-photos:${list.map((p) => p.id).join(',')}` : null
    const query = useApi(key, (signal) => fetchPlayerPhotos(list, signal))
    useRetryWhilePending(key, query)
    return query.data?.photos ?? {}
}

/** Squad photos by player id for a club (roster cut-outs first, then the same lookup). */
export function useSquadPhotos(teamId, enabled) {
    const key = enabled ? `team-photos:${teamId}` : null
    const query = useApi(key, (signal) => fetchTeamPhotos(teamId, signal))
    useRetryWhilePending(key, query)
    return query.data?.photos ?? {}
}
