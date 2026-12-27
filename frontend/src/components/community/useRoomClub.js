import { useTeam } from '../../hooks/useClub'

/** The club of a room, and the room's name. `club` is null for General, for a match room (its `match` has both clubs), for a club people asked for, and while our team list loads. */
export function useRoomClub(room) {
    const club = useTeam(room?.club_id)
    const name = room?.kind === 'general' ? 'General' : (room?.name ?? club?.short_name ?? club?.name ?? 'Club room')
    return { club, name }
}
