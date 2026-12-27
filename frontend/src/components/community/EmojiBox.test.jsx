// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EmojiBox from './EmojiBox'

// The grid itself is the library's; it needs sizes, which jsdom doesn't have.
const SIZES = { clientHeight: 40, offsetHeight: 400, offsetWidth: 360 }
let stored, picked, closed

beforeEach(() => {
    for (const [key, value] of Object.entries(SIZES)) Object.defineProperty(HTMLElement.prototype, key, { get: () => value, configurable: true })
    HTMLElement.prototype.scrollTo = () => {}
    window.HTMLDialogElement.prototype.showModal = function () {
        this.open = true
    }
    window.HTMLDialogElement.prototype.close = function () {
        this.open = false
        this.dispatchEvent(new Event('close'))
    }
    vi.stubGlobal('ResizeObserver', class {
        observe() {}
        disconnect() {}
    })
    window.HTMLCanvasElement.prototype.getContext = () => null // jsdom can't draw
    stored = {}
    Object.defineProperty(window, 'localStorage', { value: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => (stored[k] = v) }, configurable: true })
    window.matchMedia = () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} })
    picked = vi.fn()
    closed = vi.fn()
})
afterEach(() => {
    for (const key of Object.keys(SIZES)) delete HTMLElement.prototype[key]
    vi.unstubAllGlobals()
})

const open = async (leftOut = []) => {
    render(<EmojiBox beside={{ left: 10, top: 10, bottom: 40 }} leftOut={leftOut} onPick={picked} onClose={closed} />)
    await screen.findByRole('gridcell', { name: 'Grinning face' })
}
const search = async (text, name) => {
    fireEvent.change(screen.getByRole('textbox', { name: 'Search emoji' }), { target: { value: text } })
    return screen.findByRole('gridcell', { name })
}
const recent = () => {
    const bar = screen.queryByRole('toolbar', { name: 'Recently used' })
    return bar && within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label'))
}

describe('the emoji box', () => {
    it('finds one by a word, closes, and gives it', async () => {
        await open()
        expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Search emoji' }))
        fireEvent.click(await search('bangladesh', 'Bangladesh'))
        expect([closed.mock.calls.length, picked.mock.calls]).toEqual([1, [['🇧🇩']]])
        expect(JSON.parse(stored['fi-emoji'])).toEqual({ tone: 'none', recent: ['🇧🇩'] })
    })

    it('without a choice it gives nothing', async () => {
        await open()
        fireEvent.click(screen.getByRole('button', { name: 'Close' }))
        expect([closed.mock.calls.length, picked.mock.calls]).toEqual([1, []])
    })

    it('says so if there is none, also for one that is left out', async () => {
        await open(['🖕'])
        fireEvent.change(screen.getByRole('textbox', { name: 'Search emoji' }), { target: { value: 'middle finger' } })
        expect(await screen.findByText('No emoji found for “middle finger”.')).toBeTruthy()
    })

    it('gives them in the chosen skin tone, and remembers it', async () => {
        await open()
        fireEvent.click(screen.getByRole('button', { name: 'Skin tone: Yellow' }))
        fireEvent.click(screen.getByRole('button', { name: 'Medium' }))
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Skin tone: Medium' }))
        await search('thumbs down', 'Thumbs down')
        await waitFor(() => expect(screen.getByRole('gridcell', { name: 'Thumbs down' }).textContent).toBe('👎🏽'))
        fireEvent.click(screen.getByRole('gridcell', { name: 'Thumbs down' }))
        expect(picked.mock.calls).toEqual([['👎🏽']])
        expect(JSON.parse(stored['fi-emoji'])).toEqual({ tone: 'medium', recent: ['👎🏽'] })
    })

    it('shows the last ones first, without those that can’t be used any more, and not during a search', async () => {
        stored['fi-emoji'] = JSON.stringify({ tone: 'dark', recent: ['👎🏽', '🐒', 'nonsense', '🎉'] })
        await open(['🐒'])
        expect(recent()).toEqual(['Thumbs down, medium skin tone', 'Party popper'])
        await search('dog', 'Dog')
        expect(recent()).toBeNull()
        fireEvent.change(screen.getByRole('textbox', { name: 'Search emoji' }), { target: { value: '' } })
        fireEvent.click(within(screen.getByRole('toolbar', { name: 'Recently used' })).getByRole('button', { name: 'Party popper' }))
        expect(picked.mock.calls).toEqual([['🎉']])
        expect(JSON.parse(stored['fi-emoji']).recent).toEqual(['🎉', '👎🏽', '🐒', 'nonsense']) // each one once
    })

    it('works with broken or blocked storage', async () => {
        stored['fi-emoji'] = '{"tone":"purple","recent":5}'
        await open()
        expect([recent(), screen.getByRole('button', { name: 'Skin tone: Yellow' }).textContent]).toEqual([null, '✋'])
    })

    it('a row of buttons is one stop for the Tab key; the arrow keys move in it', async () => {
        await open()
        const groups = within(screen.getByRole('toolbar', { name: 'Groups' })).getAllByRole('button')
        expect(groups.map((b) => b.tabIndex)).toEqual([0, ...Array(8).fill(-1)])
        groups[0].focus()
        act(() => void fireEvent.keyDown(groups[0], { key: 'ArrowLeft' }))
        expect([document.activeElement, groups.map((b) => b.tabIndex)]).toEqual([groups[8], [...Array(8).fill(-1), 0]])
        act(() => void fireEvent.keyDown(groups[8], { key: 'ArrowRight' }))
        expect(document.activeElement).toBe(groups[0])
    })
})
