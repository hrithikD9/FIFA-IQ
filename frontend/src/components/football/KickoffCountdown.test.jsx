// @vitest-environment jsdom
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveFeedContext } from '../../context/useLiveFeed'
import { clockPeriod } from '../../hooks/useNow'
import KickoffCountdown from './KickoffCountdown'

const NOW = Date.parse('2026-12-20T18:00:00Z')
const match = (utc, status = 'scheduled') => ({ id: 1, status, utc_date: utc })
const renderAt = (m, feed = null) =>
    render(
        <LiveFeedContext.Provider value={feed}>
            <KickoffCountdown match={m} />
        </LiveFeedContext.Provider>,
    )
const tick = (ms) => act(async () => vi.advanceTimersByTime(ms))

let visibility
beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    visibility = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})

afterEach(() => {
    vi.useRealTimers()
    delete document.visibilityState
})

describe('KickoffCountdown', () => {
    it('shows days and hours, on a slow clock', async () => {
        renderAt(match('2026-12-21T19:00:00Z'))
        expect(screen.getByText('1d 1h')).toBeTruthy()
        expect(screen.getByText('Kick-off in 1 day 1 hour')).toBeTruthy()
        expect(clockPeriod()).toBe(60_000)
    })

    it('ticks every second in the last hour, then says "Starting soon"', async () => {
        renderAt(match('2026-12-20T18:00:03Z'))
        expect(screen.getByText('00:03')).toBeTruthy()
        expect(clockPeriod()).toBe(1000)
        await tick(1000)
        expect(screen.getByText('00:02')).toBeTruthy()
        await tick(2000)
        expect(screen.getByText('Starting soon')).toBeTruthy()
        expect(clockPeriod()).toBe(60_000) // no countdown needs seconds any more
    })

    it('switches to the Live badge once the live feed has the match', () => {
        renderAt(match('2026-12-20T17:59:00Z'), { ok: true, matches: [{ id: 1 }] })
        expect(screen.getByText('Live')).toBeTruthy()
        expect(screen.queryByText('Starting soon')).toBeNull()
    })

    it('shows the status and no timer for a postponed match', () => {
        const { container } = renderAt(match('2026-12-20T20:00:00Z', 'postponed'))
        expect(screen.getByText('Postponed')).toBeTruthy()
        expect(container.querySelector('time')).toBeNull()
    })

    it('stops the clock while the tab is hidden and catches up when it is back', async () => {
        renderAt(match('2026-12-20T18:10:00Z'))
        expect(screen.getByText('10:00')).toBeTruthy()
        visibility = 'hidden'
        await act(async () => document.dispatchEvent(new Event('visibilitychange')))
        expect(clockPeriod()).toBe(0)
        vi.setSystemTime(NOW + 5 * 60_000) // time passes, nothing ticks
        expect(screen.getByText('10:00')).toBeTruthy()
        visibility = 'visible'
        await act(async () => document.dispatchEvent(new Event('visibilitychange')))
        expect(screen.getByText('05:00')).toBeTruthy()
        expect(clockPeriod()).toBe(1000)
    })

    it('uses one clock for many countdowns', async () => {
        const spy = vi.spyOn(globalThis, 'setInterval')
        render(
            <>
                {[1, 2, 3, 4, 5].map((id) => (
                    <KickoffCountdown key={id} match={{ id, status: 'scheduled', utc_date: `2026-12-20T18:0${id}:00Z` }} />
                ))}
            </>,
        )
        expect(spy.mock.calls.filter(([, ms]) => ms === 1000)).toHaveLength(1)
        spy.mockRestore()
    })

    it('shows the kick-off in the user’s local time zone', () => {
        const utc = '2026-12-21T14:00:00Z'
        const { env } = globalThis.process
        const previous = env.TZ
        env.TZ = 'America/New_York' // UTC-5, unlike this machine's zone
        try {
            renderAt(match(utc))
            const local = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(utc))
            const utcText = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(utc))
            const title = document.querySelector('time').getAttribute('title')
            expect(title).toContain(local)
            expect(title).not.toContain(utcText)
            expect(title).toContain('(your time)')
            expect(document.querySelector('time').getAttribute('dateTime')).toBe(utc)
            expect(screen.getByText('20h 0m')).toBeTruthy() // the time left doesn't depend on the zone
        } finally {
            if (previous === undefined) delete env.TZ
            else env.TZ = previous
        }
    })
})
