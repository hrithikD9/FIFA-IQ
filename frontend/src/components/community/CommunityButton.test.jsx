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

beforeEach(async () => {
    vi.useFakeTimers()
    isClearSpot.mockReset().mockReturnValue(true)
    render(<MemoryRouter><CommunityButton /><input aria-label="Search" /></MemoryRouter>)
    expect(shown()).toBe(false)
    await wait(200)
})
afterEach(() => vi.useRealTimers())

describe('the floating button', () => {
    it('leads to Community, and shows once its corner is free', () => {
        expect(link().getAttribute('href')).toBe('/community')
        expect(shown()).toBe(true)
    })

    it('goes away while the page scrolls, and comes back only to a free corner', async () => {
        fireEvent.scroll(window)
        expect(shown()).toBe(false)
        await wait(150)
        fireEvent.scroll(window)
        await wait(150)
        expect(shown()).toBe(false)
        await wait(50)
        expect(shown()).toBe(true)
        isClearSpot.mockReturnValue(false)
        fireEvent.scroll(window)
        await wait(3000)
        expect(shown()).toBe(false)
    })

    it('goes away when something appears under it without scrolling', async () => {
        isClearSpot.mockReturnValue(false)
        await wait(500)
        expect(shown()).toBe(false)
    })

    it('goes away while someone types: the keyboard is open', () => {
        act(() => screen.getByLabelText('Search').focus())
        expect(shown()).toBe(false)
    })

    it('stays while it has the keyboard focus', async () => {
        act(() => link().focus())
        isClearSpot.mockReturnValue(false)
        fireEvent.scroll(window)
        expect(shown()).toBe(true)
        await wait(2000)
        expect(shown()).toBe(true)
    })
})
