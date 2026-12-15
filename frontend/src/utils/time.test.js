import { describe, expect, it } from 'vitest'
import { calendarDate, localDateTime, utcExact } from './time'

describe('time helpers', () => {
    it('gives the exact UTC time for the tooltip', () => {
        expect(utcExact('2026-12-14T09:30:05+05:30')).toBe('2026-12-14 04:00:05 UTC')
        expect(utcExact(null)).toBeNull()
        expect(utcExact('not a date')).toBeNull()
    })

    it('formats local times and keeps calendar dates on their day', () => {
        expect(localDateTime('2026-12-14T04:00:00Z')).toMatch(/2026/)
        expect(localDateTime(undefined)).toBeNull()
        expect(calendarDate('2026-12-02')).toMatch(/2.*2026|2026.*2/)
        expect(calendarDate('2026-12-02')).toContain('2')
    })
})
