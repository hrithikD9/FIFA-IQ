// @vitest-environment jsdom
import React from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchLiveMatches } from '../services/footballApi'
import { LIVE_POLL_MS, useLiveMatches } from './useLiveMatches'

vi.mock('../services/footballApi', () => ({ fetchLiveMatches: vi.fn() }))

let polls
const Probe = () => {
    const poll = useLiveMatches()
    if (poll) polls.push(poll)
    return null
}

let visibility
const setVisibility = async (state) => {
    visibility = state
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
}

beforeEach(() => {
    vi.useFakeTimers()
    polls = []
    visibility = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
    fetchLiveMatches.mockReset()
    fetchLiveMatches.mockResolvedValue({ matches: [{ id: 1 }], meta: {} })
})

afterEach(() => {
    vi.useRealTimers()
    delete document.visibilityState
})

const tick = (ms) => act(async () => vi.advanceTimersByTime(ms))

describe('useLiveMatches', () => {
    it('polls at once and then every minute while the tab is visible', async () => {
        render(<Probe />)
        await tick(0)
        expect(fetchLiveMatches).toHaveBeenCalledTimes(1)
        expect(polls.at(-1)).toEqual({ ok: true, matches: [{ id: 1 }] })
        await tick(LIVE_POLL_MS)
        expect(fetchLiveMatches).toHaveBeenCalledTimes(2)
    })

    it('pauses while the tab is hidden, and polls at once when it is visible again', async () => {
        render(<Probe />)
        await tick(0)
        await setVisibility('hidden')
        await tick(LIVE_POLL_MS * 5)
        expect(fetchLiveMatches).toHaveBeenCalledTimes(1)
        await setVisibility('visible')
        expect(fetchLiveMatches).toHaveBeenCalledTimes(2)
        await tick(LIVE_POLL_MS)
        expect(fetchLiveMatches).toHaveBeenCalledTimes(3)
    })

    it('does not poll at all in a tab opened in the background', async () => {
        visibility = 'hidden'
        render(<Probe />)
        await tick(LIVE_POLL_MS * 3)
        expect(fetchLiveMatches).not.toHaveBeenCalled()
    })

    it('marks failed polls and old copies as not ok, keeping the last list for the badge', async () => {
        render(<Probe />)
        await tick(0)
        fetchLiveMatches.mockRejectedValueOnce(new Error('offline'))
        await tick(LIVE_POLL_MS)
        expect(polls.at(-1)).toEqual({ ok: false, matches: [{ id: 1 }] })
        fetchLiveMatches.mockResolvedValueOnce({ matches: [], meta: { stale: true } })
        await tick(LIVE_POLL_MS)
        expect(polls.at(-1)).toEqual({ ok: false, matches: [] })
    })
})
