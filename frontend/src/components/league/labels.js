export const teamName = (team) => team?.short_name || team?.name

/** Result label for a pick ("Barça win", "Draw"). */
export const pickLabel = (pick, match) =>
    pick === 'draw' ? 'Draw' : `${teamName(pick === 'home' ? match.home_team : match.away_team)} win`
