import { authenticatedFetch } from './api'

// Match prediction endpoints. Errors propagate as ApiError (with .status) so
// pages can show retry states and validation messages.

/** Active model ({ model, teams }). */
export const fetchModel = (signal) => authenticatedFetch('/predictions/model', { signal })

/** Probabilities for two teams; writes nothing. */
export const computePrediction = ({ homeTeam, awayTeam, neutral = false, matchType = 'friendly', kickoffUtc = null }, signal) =>
    authenticatedFetch('/predictions/compute', {
        method: 'POST',
        body: JSON.stringify({
            home_team: homeTeam,
            away_team: awayTeam,
            neutral,
            match_type: matchType,
            kickoff_utc: kickoffUtc,
        }),
        signal,
    })

/** The real prediction and a hypothetical one with `overrides` applied (never saved). */
export const whatIfPrediction = ({ homeTeam, awayTeam, neutral = false, matchType = 'friendly', kickoffUtc = null, overrides }, signal) =>
    authenticatedFetch('/predictions/what-if', {
        method: 'POST',
        body: JSON.stringify({
            home_team: homeTeam,
            away_team: awayTeam,
            neutral,
            match_type: matchType,
            kickoff_utc: kickoffUtc,
            overrides,
        }),
        signal,
    })

/**
 * Save for the current user. The server recomputes the probabilities with the
 * current model; `externalMatchId` links it to a real fixture for grading.
 */
export const savePrediction = ({
    homeTeam,
    awayTeam,
    neutral = false,
    matchType = 'friendly',
    externalMatchId = null,
    kickoffUtc = null,
}) =>
    authenticatedFetch('/predictions/save', {
        method: 'POST',
        body: JSON.stringify({
            home_team: homeTeam,
            away_team: awayTeam,
            neutral,
            match_type: matchType,
            external_match_id: externalMatchId,
            kickoff_utc: kickoffUtc,
        }),
    })

/** The model graded against the latest World Cup's real results. */
export const fetchModelCheck = (signal) => authenticatedFetch('/predictions/model-check', { signal })
