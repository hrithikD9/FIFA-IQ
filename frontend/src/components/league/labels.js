export const teamName = (team) => team?.short_name || team?.name

/** Result label for a pick ("Barça win", "Draw"). */
export const pickLabel = (pick, match) =>
    pick === 'draw' ? 'Draw' : `${teamName(pick === 'home' ? match.home_team : match.away_team)} win`

// From ml/reports/club_elo.md (held-back season).
export const CLUB_MODEL_TESTED =
    'Club model tested on the 2025/26 season: 51.4% correct over 1,940 matches, versus 44.6% for always picking the home team.'
