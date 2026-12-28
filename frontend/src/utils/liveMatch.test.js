import { describe, expect, it } from 'vitest'
import { gist, isNewer, lookAt, scorersMissing } from './liveMatch'

const look = (status, updated, at) => lookAt({ id: 1, status, score: {}, last_updated: updated && `2026-12-28T20:${updated}:00Z` }, at && `2026-12-28T20:${at}:00.5+00:00`)

describe('isNewer', () => {
    it.each([
        ['asked later', look('live', null, 11), look('live', null, 10)],
        ['asked later, the same update', look('live', 10, 12), look('scheduled', 10, 11)],
        ['updated later, though asked earlier', look('live', 11, 12), look('live', 10, 13)],
        ['the end of the match, whatever the times say', look('finished', 10, 11), look('live', 12, 13)],
        ['a correction after the end', look('finished', 14, 15), look('finished', 10, 11)],
    ])('%s', (_, a, b) => {
        expect(isNewer(a, b)).toBe(true)
        expect(isNewer(b, a)).toBe(false)
    })

    it('not the same look again', () => expect(isNewer(look('live', 10, 11), look('live', 10, 11))).toBe(false))
})

it('counts the status and the goals as a change, not the half-time score', () => {
    const match = { status: 'live', score: { home: 1, away: 0, half_time: { home: null } } }
    expect(gist(match)).toBe(gist({ ...match, score: { ...match.score, half_time: { home: 1 } } }))
    expect(gist(match)).not.toBe(gist({ ...match, status: 'halftime' }))
    expect(gist(match)).not.toBe(gist({ ...match, score: { home: 0, away: 0 } }))
})

it('knows when the scorers are behind the score', () => {
    const events = [{ type: 'goal' }, { type: 'own_goal' }, { type: 'missed_penalty' }, { type: 'yellow_card' }]
    expect(scorersMissing(events, { home: 1, away: 1 })).toBe(false)
    expect(scorersMissing(events, { home: 2, away: 1 })).toBe(true)
    expect(scorersMissing([], { home: null, away: null })).toBe(false)
})
