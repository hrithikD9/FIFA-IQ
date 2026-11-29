// Helpers for the sign-up wizard and profile completion.

export const MAX_PLAYERS = 10
export const GROUP_LABELS = { GK: 'Goalkeepers', DEF: 'Defenders', MID: 'Midfielders', ATT: 'Forwards' }
export const crestOf = (team) => team?.logo_url || team?.flag_url || null
export const teamRef = (team) => ({ id: team.id, name: team.name, short_name: team.short_name, tla: team.tla, crest: crestOf(team), league: team.league })
