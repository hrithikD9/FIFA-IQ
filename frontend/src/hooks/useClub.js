import { useEffect, useState } from 'react'
import { fetchTeams } from '../services/teamApi'

let loaded = null // the teams by id
let loading = null

/** Our team list, loaded once per tab. After a failure the next one to ask tries again. */
const loadTeams = () =>
    (loading ??= fetchTeams().then(
        (teams) => (loaded = new Map(teams.map((t) => [t.id, t]))),
        () => (loading = null),
    ))

/** The club or national team with this id in our team list. Null while it loads, if that fails, and if it isn't in it. */
export function useTeam(id) {
    const [teams, setTeams] = useState(loaded)

    useEffect(() => {
        if (id != null && !teams) loadTeams().then(setTeams)
    }, [id, teams])

    return teams?.get(id) ?? null
}

/** The same, only for clubs. */
export function useClub(id) {
    const team = useTeam(id)
    return team?.league === 'International' ? null : team
}
