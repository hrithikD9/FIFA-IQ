import { useEffect, useState } from 'react'
import { fetchTeams } from '../services/teamApi'

let loaded = null // the clubs by id
let loading = null

/** Our team list, loaded once per tab. After a failure the next one to ask tries again. */
const loadClubs = () =>
    (loading ??= fetchTeams().then(
        (teams) => (loaded = new Map(teams.filter((t) => t.league !== 'International').map((t) => [t.id, t]))),
        () => (loading = null),
    ))

/** The club with this id in our team list. Null while it loads, if that fails, and if it isn't in it. */
export function useClub(id) {
    const [clubs, setClubs] = useState(loaded)

    useEffect(() => {
        if (id != null && !clubs) loadClubs().then(setClubs)
    }, [id, clubs])

    return clubs?.get(id) ?? null
}
