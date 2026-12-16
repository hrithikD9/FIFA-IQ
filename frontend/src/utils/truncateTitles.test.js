// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { installTruncateTitles } from './truncateTitles'

const make = (text, { overflow, title } = {}) => {
    const el = document.createElement('span')
    el.className = 'truncate'
    el.textContent = text
    if (title) el.title = title
    Object.defineProperty(el, 'scrollWidth', { value: overflow ? 200 : 50 })
    Object.defineProperty(el, 'clientWidth', { value: 50 })
    document.body.append(el)
    return el
}

let uninstall
afterEach(() => {
    uninstall?.()
    document.body.innerHTML = ''
})

describe('installTruncateTitles', () => {
    it('gives cut-off text its full text as a title on hover', () => {
        uninstall = installTruncateTitles()
        const el = make('Club Atlético de Madrid', { overflow: true })
        el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        expect(el.title).toBe('Club Atlético de Madrid')
    })

    it('leaves text that fits, and existing titles, alone', () => {
        uninstall = installTruncateTitles()
        const fits = make('Barça')
        const titled = make('Real Madrid CF', { overflow: true, title: 'Real Madrid' })
        fits.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        titled.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        expect(fits.title).toBe('')
        expect(titled.title).toBe('Real Madrid')
    })
})
