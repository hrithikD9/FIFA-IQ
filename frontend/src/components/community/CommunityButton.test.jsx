// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isClearSpot } from '../../utils/clearSpot'
import CommunityButton from './CommunityButton'

vi.mock('../../utils/clearSpot', () => ({ isClearSpot: vi.fn() }))

const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))
const link = () => screen.getByLabelText('Open Community')
const shown = () => !link().className.includes('invisible')
const up = () => Number(link().style.translate.match(/^0 -?(\d+)px$/)?.[1] ?? 0)
const free = (...places) => isClearSpot.mockImplementation((_, place) => places.includes(place))
const scrollTo = (y) => {
    window.scrollY = y
    fireEvent.scroll(window)
}

beforeEach(async () => {
    vi.useFakeTimers()
    window.scrollY = 0
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5000, configurable: true }) // jsdom has no layout
    isClearSpot.mockReset().mockReturnValue(true)
    render(<MemoryRouter><CommunityButton /><input aria-label="Search" /></MemoryRouter>)
    expect(shown()).toBe(false)
    await wait(200)
})
afterEach(() => {
    delete document.documentElement.scrollHeight
    vi.useRealTimers()
})

describe('the floating button', () => {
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
