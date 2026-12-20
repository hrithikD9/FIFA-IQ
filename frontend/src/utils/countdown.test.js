import { describe, expect, it } from 'vitest'
import { countdownState, formatCountdown, spokenCountdown } from './countdown'

const MIN = 60_000
const HOUR = 60 * MIN

describe('formatCountdown', () => {
    it.each([
        [25 * HOUR, '1d 1h'],
        [24 * HOUR, '1d 0h'],
        [24 * HOUR - 1, '23h 59m'],
        [23 * HOUR + 59 * MIN, '23h 59m'],
        [60 * MIN, '1h 0m'],
        [60 * MIN - 1, '59:59'],
        [59 * MIN + 59_000, '59:59'],
        [65_000, '01:05'],
        [999, '00:00'],
        [0, null],
        [-5_000, null],
    ])('%i ms -> %s', (ms, text) => {
        expect(formatCountdown(ms)).toBe(text)
    })

    it('has words for screen readers', () => {
        expect(spokenCountdown(25 * HOUR)).toBe('1 day 1 hour')
        expect(spokenCountdown(5 * HOUR + 12 * MIN)).toBe('5 hours 12 minutes')
        expect(spokenCountdown(90_000)).toBe('2 minutes')
    })
})

describe('countdownState', () => {
    const now = Date.parse('2026-12-20T18:00:00Z')
    const match = (status, utc = '2026-12-20T20:00:00Z') => ({ id: 1, status, utc_date: utc })

    it('counts down to a scheduled match, urgent in the last hour', () => {
        expect(countdownState(match('scheduled'), now)).toMatchObject({ kind: 'countdown', text: '2h 0m', urgent: false })
        expect(countdownState(match('scheduled', '2026-12-20T18:30:00Z'), now)).toMatchObject({ text: '30:00', urgent: true })
    })

    it('says "Starting soon" at kick-off time until the live feed has it, then Live', () => {
        expect(countdownState(match('scheduled', '2026-12-20T18:00:00Z'), now)).toEqual({ kind: 'soon' })
        expect(countdownState(match('scheduled', '2026-12-20T18:00:00Z'), now, true)).toEqual({ kind: 'live' })
        expect(countdownState(match('live'), now)).toEqual({ kind: 'live' })
        expect(countdownState(match('halftime'), now)).toEqual({ kind: 'live' })
    })

    it('shows the status, with no timer, for postponed, suspended and cancelled matches', () => {
        for (const status of ['postponed', 'suspended', 'cancelled']) {
            expect(countdownState(match(status), now)).toEqual({ kind: 'status', status })
        }
        expect(countdownState(match('finished'), now)).toEqual({ kind: 'none' })
    })
})
