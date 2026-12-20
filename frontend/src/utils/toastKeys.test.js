// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { claimToast, resetToastKeys, rowToastKeys } from './toastKeys'

beforeEach(() => resetToastKeys())

describe('rowToastKeys', () => {
    it('gives kick-off and result rows the same keys as the live-score toasts', () => {
        expect(rowToastKeys({ id: 9, kind: 'result', title: 'FT: Barça 2–1 Real Madrid', link: '/results/1' })).toEqual(['row:9', 'result:1'])
        expect(rowToastKeys({ id: 8, kind: 'match_reminder', title: 'Kick-off: Barça vs Real Madrid', link: '/results/1' })).toEqual(['row:8', 'live:1'])
        // A reminder a day ahead is a different event.
        expect(rowToastKeys({ id: 7, kind: 'match_reminder', title: 'Coming up: Barça vs Real Madrid', link: '/results/1' })).toEqual(['row:7'])
        expect(rowToastKeys({ id: 6, kind: 'standings', title: 'Barça up to 1st', link: '/league' })).toEqual(['row:6'])
    })
})

describe('claimToast', () => {
    it('lets each event through once, whichever source shows it first', () => {
        expect(claimToast(['result:1'])).toBe(true) // live-score toast
        expect(claimToast(rowToastKeys({ id: 9, kind: 'result', link: '/results/1' }))).toBe(false) // its notification row
        expect(claimToast(['row:10'])).toBe(true)
        expect(claimToast(['row:10'])).toBe(false) // Realtime, then the next poll
    })
})
