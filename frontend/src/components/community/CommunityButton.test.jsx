// @vitest-environment jsdom
import React, { useLayoutEffect } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isClearSpot } from '../../utils/clearSpot'
import { forgetUnread, setUnread } from '../../utils/unread'
import CommunityButton from './CommunityButton'

vi.mock('../../utils/clearSpot', () => ({ isClearSpot: vi.fn() }))

const Place = () => {
    const { pathname, state } = useLocation()
    return <output>{JSON.stringify([pathname, state])}</output>
}
const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))
const link = () => screen.getByLabelText(/^Open Community/)
const shown = () => !link().className.includes('invisible')
const up = () => Number(link().style.translate.match(/^0 -?(\d+)px$/)?.[1] ?? 0)
const free = (...places) => isClearSpot.mockImplementation((_, place) => places.includes(place))
const scrollTo = (y) => {
    window.scrollY = y
    fireEvent.scroll(window)
}

beforeEach(async () => {
    vi.useFakeTimers()
    forgetUnread()
    window.scrollY = 0
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5000, configurable: true }) // jsdom has no layout
    isClearSpot.mockReset().mockReturnValue(true)
    render(<MemoryRouter><CommunityButton /><input aria-label="Search" /><Place /></MemoryRouter>)
    expect(shown()).toBe(false)
    await wait(200)
})
afterEach(() => {
    delete document.documentElement.scrollHeight
    vi.useRealTimers()
})

describe('the floating button', () => {
    it('logs no error when its page goes away', () => {
        cleanup()
        const errors = vi.fn((e) => e.preventDefault())
        window.addEventListener('error', errors)
        // Something happens on the page right after the button is gone, and before React has run every clean-up.
        const Next = () => {
            useLayoutEffect(() => () => document.dispatchEvent(new Event('focusin')), [])
        }
        render(<MemoryRouter><CommunityButton /><Next /></MemoryRouter>).unmount()
        window.removeEventListener('error', errors)
        expect(errors).not.toHaveBeenCalled()
    })

    it('leads to Community, and shows soon after the page opens', () => {
        expect(link().getAttribute('href')).toBe('/community')
        expect([shown(), up()]).toEqual([true, 0])
    })

    it('goes away while the page scrolls down, and comes back shortly after', async () => {
        scrollTo(100)
        expect(shown()).toBe(false)
        await wait(150)
        scrollTo(200)
        await wait(150) // a regular look falls in here
        expect(shown()).toBe(false)
        await wait(50)
        expect(shown()).toBe(true)
    })

    it('comes back at once when scrolling up, and stays', async () => {
        scrollTo(500)
        scrollTo(480)
        expect(shown()).toBe(true)
        free() // things pass under it
        scrollTo(400)
        expect(shown()).toBe(true)
    })

    it('stays when a phone bounces at the end of the page', async () => {
        scrollTo(5000)
        await wait(200)
        scrollTo(5060)
        expect(shown()).toBe(true)
    })

    it('moves up a little if something to tap is under it, and goes away only if that doesn’t help', async () => {
        free(36, 48)
        await wait(500)
        expect([shown(), up()]).toEqual([true, 36])
        free()
        await wait(500)
        expect(shown()).toBe(false)
    })

    it('doesn’t jump back and forth while the page is still', async () => {
        free(36)
        await wait(500)
        free(0, 36)
        await wait(3000)
        expect(up()).toBe(36)
        scrollTo(100)
        await wait(200)
        expect(up()).toBe(0)
    })

    it('goes back to its corner after scrolling up', async () => {
        scrollTo(500)
        free(36)
        await wait(200)
        expect(up()).toBe(36)
        free(0, 36)
        scrollTo(400)
        expect(up()).toBe(36)
        await wait(200)
        expect([shown(), up()]).toEqual([true, 0])
    })

    it('goes away while someone types, also when the page scrolls up: the keyboard is open', async () => {
        act(() => screen.getByLabelText('Search').focus())
        expect(shown()).toBe(false)
        scrollTo(100)
        scrollTo(50)
        expect(shown()).toBe(false)
        await wait(1000)
        expect(shown()).toBe(false)
    })

    it('stays while it has the keyboard focus', async () => {
        act(() => link().focus())
        free()
        scrollTo(100)
        expect(shown()).toBe(true)
        await wait(2000)
        expect(shown()).toBe(true)
    })
})

describe('its number of unread messages', () => {
    const says = () => [link().getAttribute('aria-label'), link().querySelector('[aria-hidden="true"]:not(svg)')?.textContent ?? null]

    it('none, one, nine, and "9+" above', () => {
        expect(says()).toEqual(['Open Community', null])
        for (const [n, label, sign] of [[1, '1 unread message', '1'], [9, '9 unread messages', '9'], [10, 'more than 9 unread messages', '9+'], [30, 'more than 9 unread messages', '9+']]) {
            act(() => setUnread({ unread: n }))
            expect(says()).toEqual([`Open Community, ${label}`, sign])
        }
    })

    it.each([
        ['none', { unread: 0, unread_room: null }, ['/community', null]],
        ['all in one room', { unread: 3, unread_room: 7 }, ['/community/7', { opened: true, unread: true }]],
        ['in several rooms', { unread: 3, unread_room: null }, ['/community', { pick: true }]],
    ])('%s: where it leads', (_, answer, place) => {
        act(() => setUnread(answer))
        fireEvent.click(link())
        expect(JSON.parse(document.querySelector('output').textContent)).toEqual(place)
    })
})
