/*
 * Which numbers a comparison shows depends on the two players' positions, so a
 * midfielder isn't judged on a striker's goal tally and a defender isn't judged
 * on goals at all.
 *
 * The free data tier has per-player goals / assists / appearances / penalties
 * (from the scorer tables) and, for context, the club's league record so far
 * (clean sheets, goals for and against). Club figures are labelled as such.
 */

/** Everything a profile can show for one player. Unknown values are null. */
export function metrics(data) {
    const stats = data?.season_stats ?? []
    const record = data?.club_record ?? null
    const inTables = stats.length > 0
    const sum = (k) => stats.reduce((n, s) => n + (s[k] ?? 0), 0)
    const goals = inTables ? sum('goals') : null
    const assists = inTables ? sum('assists') : null
    const penalties = inTables ? sum('penalties') : null
    const played = inTables ? sum('played') : null
    const involvements = inTables ? goals + assists : null
    const per = (v) => (v != null && played ? v / played : null)

    // Share of the club's league goals the player scored or set up (league numbers only).
    const league = record && stats.find((s) => s.competition?.code === record.competition?.code)
    const leagueInvolvements = league ? (league.goals ?? 0) + (league.assists ?? 0) : 0
    const share = record?.goals_for ? (league ? leagueInvolvements / record.goals_for : 0) : null

    return {
        goals,
        assists,
        penalties,
        played,
        involvements,
        nonPenaltyGoals: inTables ? goals - penalties : null,
        goalsPerMatch: per(goals),
        assistsPerMatch: per(assists),
        involvementsPerMatch: per(involvements),
        share,
        cleanSheets: record ? record.clean_sheets : null,
        cleanSheetRate: record?.played ? record.clean_sheets / record.played : null,
        conceded: record ? record.goals_against : null,
        concededPerMatch: record?.played ? record.goals_against / record.played : null,
        clubPlayed: record ? record.played : null,
    }
}

const dec = (v) => v.toFixed(2)
const pct = (v) => `${Math.round(v * 100)}%`

const ROW = {
    goals: { label: 'Goals', key: 'goals' },
    nonPenaltyGoals: { label: 'Non-penalty goals', key: 'nonPenaltyGoals' },
    goalsPerMatch: { label: 'Goals per match', key: 'goalsPerMatch', format: dec },
    assists: { label: 'Assists', key: 'assists' },
    assistsPerMatch: { label: 'Assists per match', key: 'assistsPerMatch', format: dec },
    involvements: { label: 'Goal involvements', key: 'involvements', hint: 'Goals + assists' },
    involvementsPerMatch: { label: 'Involvements per match', key: 'involvementsPerMatch', format: dec },
    share: { label: 'Share of club’s league goals', key: 'share', format: pct, hint: 'Scored or assisted' },
    played: { label: 'Appearances', key: 'played' },
    cleanSheets: { label: 'Clean sheets', key: 'cleanSheets', club: true },
    cleanSheetRate: { label: 'Clean-sheet rate', key: 'cleanSheetRate', format: pct, club: true },
    concededPerMatch: { label: 'Conceded per match', key: 'concededPerMatch', format: dec, club: true, lower: true },
    conceded: { label: 'Goals conceded', key: 'conceded', club: true, lower: true },
    clubPlayed: { label: 'League matches', key: 'clubPlayed', club: true, neutral: true },
}

const pickRows = (...keys) => keys.map((k) => ROW[k])

const PROFILES = {
    ATT: {
        title: 'Forward comparison',
        note: 'Forwards are judged mainly on scoring, with penalties separated out.',
        rows: pickRows('goals', 'nonPenaltyGoals', 'goalsPerMatch', 'assists', 'involvements', 'share', 'played'),
    },
    MID: {
        title: 'Midfielder comparison',
        note: 'Midfielders are judged on creating as well as scoring.',
        rows: pickRows('assists', 'involvements', 'involvementsPerMatch', 'assistsPerMatch', 'goals', 'share', 'played'),
    },
    ATTACK: {
        title: 'Attacking contribution',
        note: 'Forward vs midfielder: compared on total goal involvement, so a creator isn’t marked down for scoring less.',
        rows: pickRows('involvements', 'involvementsPerMatch', 'share', 'assists', 'goals', 'played'),
    },
    DEF: {
        title: 'Defender comparison',
        note: 'Defenders are compared on their club’s defensive record, plus their own goal threat.',
        rows: pickRows('cleanSheets', 'cleanSheetRate', 'concededPerMatch', 'goals', 'assists', 'involvements'),
    },
    GK: {
        title: 'Goalkeeper comparison',
        note: 'Goalkeepers are compared on their club’s defensive record.',
        rows: pickRows('cleanSheets', 'cleanSheetRate', 'concededPerMatch', 'conceded', 'clubPlayed'),
    },
    DEFENCE: {
        title: 'Defensive comparison',
        note: 'Defender vs goalkeeper: compared on their clubs’ defensive records.',
        rows: pickRows('cleanSheets', 'cleanSheetRate', 'concededPerMatch', 'conceded', 'involvements'),
    },
    MIXED: {
        title: 'Different roles',
        note: 'Attacker vs defender: each player’s own goal involvements, alongside their clubs’ defensive records.',
        rows: pickRows('involvements', 'involvementsPerMatch', 'share', 'cleanSheets', 'concededPerMatch', 'played'),
    },
}

const ATTACKING = new Set(['ATT', 'MID'])

/** The comparison profile for two position groups ('GK' | 'DEF' | 'MID' | 'ATT' | null). */
export function compareProfile(a, b) {
    // An unknown position is compared as an attacker would be (the scorer tables are all we know).
    const x = a ?? 'ATTACK'
    const y = b ?? 'ATTACK'
    if (x === y) return { id: x, ...PROFILES[x] }
    const attack = (g) => ATTACKING.has(g) || g === 'ATTACK'
    if (attack(x) && attack(y)) return { id: 'ATTACK', ...PROFILES.ATTACK }
    if (!attack(x) && !attack(y)) return { id: 'DEFENCE', ...PROFILES.DEFENCE }
    return { id: 'MIXED', ...PROFILES.MIXED }
}

/** The leading side for one row: 'a', 'b' or null (level, unknown or not a contest). */
export function leader(row, a, b) {
    if (row.neutral || a == null || b == null || a === b) return null
    return (row.lower ? a < b : a > b) ? 'a' : 'b'
}

export const POSITION_LABEL = { GK: 'Goalkeeper', DEF: 'Defender', MID: 'Midfielder', ATT: 'Forward' }
