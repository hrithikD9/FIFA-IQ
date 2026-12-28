/*
 * What can change while a match is on (status and score), from two places: the match itself
 * (GET /football/matches/:id) and the live feed that the app shell asks for every minute.
 * hooks/useLiveMatch.js keeps the newest look at it. Pure functions.
 */

export const PLAYING = new Set(['live', 'halftime'])

const time = (iso) => Date.parse(iso) || 0

/** `at`: when the backend got it from the provider. */
export const lookAt = (match, at) => ({ id: match.id, status: match.status, score: match.score, updated: time(match.last_updated), at: time(at) })

/** What counts as a change: the status and the goals. */
export const gist = ({ status, score }) => [status, score?.home, score?.away].join()

/**
 * Whether look `a` is newer than `b`. The end of a match is final; otherwise the provider's own "last updated" comes first
 * (its answers about one match and about all that are on don't always change at the same moment), then when it was asked.
 */
export const isNewer = (a, b) => {
    const order = [Number(a.status === 'finished') - Number(b.status === 'finished'), a.updated - b.updated, a.at - b.at]
    return (order.find(Boolean) ?? 0) > 0
}

const GOALS = new Set(['goal', 'penalty_goal', 'own_goal'])

/** Whether the scorers don't add up to the score (another provider, often a few minutes behind). */
export const scorersMissing = (events, score) => (events ?? []).filter((e) => GOALS.has(e.type)).length !== (score?.home ?? 0) + (score?.away ?? 0)
