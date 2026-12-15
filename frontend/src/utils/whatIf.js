// "What if?" scenarios: the controls' state, the overrides sent to the server and presets.
// `base` = { homeTeam, awayTeam, neutral, matchType, asOf } of the real prediction.

export const ELO_SHIFT = { min: -100, max: 100, step: 25 }

export const FORM_MODES = ['current', 'date', 'home_year', 'away_year']

export const initialScenario = (base) => ({
    venue: base.neutral ? 'neutral' : 'home',
    matchType: base.matchType,
    form: 'current',
    formDate: '',
    eloHome: 0,
    eloAway: 0,
})

/** "2026-11-18" -> "2025-11-18" (365 days earlier, as the server counts a year). */
export const yearBefore = (isoDate) => {
    const d = new Date(`${isoDate}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() - 365)
    return d.toISOString().slice(0, 10)
}

export const clampDate = (iso, min, max) => (min && iso < min ? min : max && iso > max ? max : iso)

/** Only what differs from the real prediction, in the API's shape. */
export const buildOverrides = (scenario, base) => {
    const out = {}
    if (scenario.venue !== initialScenario(base).venue) out.venue = scenario.venue
    if (scenario.matchType !== base.matchType) out.match_type = scenario.matchType
    if (scenario.form === 'date' && scenario.formDate) out.form_date = scenario.formDate
    if (scenario.form === 'home_year') out.form_year_earlier = 'home'
    if (scenario.form === 'away_year') out.form_year_earlier = 'away'
    if (scenario.eloHome) out.elo_shift_home = scenario.eloHome
    if (scenario.eloAway) out.elo_shift_away = scenario.eloAway
    return out
}

export const formatShift = (n) => (n > 0 ? `+${n}` : `${n}`)

/** One-click scenarios for demos: each fills the controls (from the real inputs); Run still sends it. */
export const scenarioPresets = (base, { dataFrom, dataUpTo } = {}) => {
    const start = initialScenario(base)
    return [
        base.neutral
            ? { id: 'venue', label: `Give ${base.homeTeam} home advantage`, scenario: { ...start, venue: 'home' } }
            : { id: 'venue', label: 'Play at a neutral venue', scenario: { ...start, venue: 'neutral' } },
        base.matchType === 'world_cup'
            ? { id: 'type', label: 'Make it a friendly', scenario: { ...start, matchType: 'friendly' } }
            : { id: 'type', label: 'Make it a World Cup match', scenario: { ...start, matchType: 'world_cup' } },
        {
            id: 'form',
            label: "Last year's form",
            scenario: { ...start, form: 'date', formDate: clampDate(yearBefore(base.asOf), dataFrom, dataUpTo) },
        },
    ]
}
