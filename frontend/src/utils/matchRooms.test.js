import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { byKickoff, endText, isOn, kickoffText, matchStatus } from './matchRooms'

const NOW = new Date(2027, 0, 2, 12, 0).getTime() // the user's own time
const at = (...parts) => new Date(2027, 0, ...parts).toISOString()
const room = (kickoff, extra) => ({ kickoff, ended_at: null, end_reason: null, deleted_at: null, ...extra })
const ended = (end_reason) => room(at(2, 9), { ended_at: at(2, 11), end_reason, deleted_at: at(3, 11, 5) })

// 24 hours and English, whatever the computer has.
beforeAll(() => {
    const { toLocaleTimeString, toLocaleDateString } = Date.prototype
    vi.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(function (_, o) {
        return toLocaleTimeString.call(this, 'en-GB', o)
    })
    vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (_, o) {
        return toLocaleDateString.call(this, 'en-US', o)
    })
})
afterAll(() => vi.restoreAllMocks())

it.each([
    [[2, 21, 0], 'Today, 21:00'],
    [[2, 0, 5], 'Today, 00:05'],
    [[3, 0, 0], 'Tomorrow, 00:00'],
    [[4, 0, 0], 'Mon, Jan 4, 00:00'],
    [[1, 21, 0], 'Fri, Jan 1, 21:00'],
])('the kick-off on %j: %s', (when, text) => expect(kickoffText(at(...when), NOW)).toBe(text))

describe('the state of a match', () => {
    it.each([
        ['before', room(at(2, 12, 1)), 'Today, 12:01', false],
        ['from the kick-off on', room(at(2, 12)), 'Live', true],
        ['at full time', ended('finished'), 'Full time', false],
        ['when nobody said it was over', ended('time'), 'Full time', false],
        ['postponed', ended('postponed'), 'Postponed', false],
        ['cancelled', ended('cancelled'), 'Cancelled', false],
    ])('%s', (_, match, text, on) => expect([matchStatus(match, NOW), isOn(match, NOW)]).toEqual([text, on]))
})

it.each([
    ['finished', 'The match is over, so this room is read-only. It will be deleted tomorrow, 11:05.'],
    ['time', 'The match is over, so this room is read-only. It will be deleted tomorrow, 11:05.'],
    ['postponed', 'The match was postponed, so this room is read-only. If a new date is set before it is deleted, it opens again. It will be deleted tomorrow, 11:05.'],
    ['cancelled', 'The match was cancelled, so this room is read-only. It will be deleted tomorrow, 11:05.'],
])('why it is read-only: %s', (reason, text) => expect(endText(ended(reason), NOW)).toBe(text))

it('the list: by kick-off, ended ones last', () => {
    const [a, b, c, d] = [ended('finished'), room(at(9, 12)), room(at(2, 11)), room(at(3, 12))]
    expect([a, b, c, d].sort(byKickoff)).toEqual([c, d, b, a])
})
