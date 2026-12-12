import { authenticatedFetch } from './api'

// Fan vs AI prediction league. Picks lock at kick-off (the server returns 409).

/** Open fixtures for the next week: [{ match, you, model }]. */
export const fetchLeagueFixtures = (signal) => authenticatedFetch('/league/fixtures', { signal })

/** Save or change a pick: a result, or an exact score (the result follows from it). */
export const saveLeaguePick = ({ matchId, pick = null, homeGoals = null, awayGoals = null }) =>
    authenticatedFetch('/league/picks', {
        method: 'POST',
        body: JSON.stringify({ external_match_id: matchId, pick, home_goals: homeGoals, away_goals: awayGoals }),
    })

/** Season and this round's standings, with the FIFA-IQ model. */
export const fetchLeaderboard = (signal) => authenticatedFetch('/league/leaderboard', { signal })

/** Your season totals and last round's matches. */
export const fetchLeagueMe = (signal) => authenticatedFetch('/league/me', { signal })
