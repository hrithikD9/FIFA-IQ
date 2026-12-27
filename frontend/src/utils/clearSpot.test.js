// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isClearSpot } from './clearSpot'

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
const button = rect(276, 576, 48, 48)
let floating, under

const at = (html, box, text) => {
    const holder = document.createElement('div')
    holder.innerHTML = html
    const el = holder.firstElementChild
    el.getBoundingClientRect = () => box
    el.textRect = text
    under = [...under, el]
    return el
}

beforeEach(() => {
    under = []
    floating = document.createElement('a')
    floating.href = '/community'
    floating.textContent = 'x'
    floating.getBoundingClientRect = () => button
    // jsdom has no layout.
    document.elementsFromPoint = (x, y) => [floating, ...under.filter((el) => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom }), document.body]
    document.createRange = () => ({ selectNodeContents(node) { this.el = node.parentElement }, getClientRects() { return this.el.textRect ? [this.el.textRect] : [] } })
})
afterEach(() => {
    delete document.elementsFromPoint
    delete document.createRange
})

describe('isClearSpot', () => {
    it('is clear on the page itself', () => expect(isClearSpot(floating)).toBe(true))

    it.each([
        ['a button', '<button></button>', rect(300, 600, 40, 40)],
        ['a link', '<a href="/x"></a>', rect(280, 580, 60, 20)],
        ['a switch', '<div role="switch"></div>', rect(280, 580, 44, 24)],
        ['a crest', '<img alt="" />', rect(300, 560, 40, 40)],
        ['a field, also a wide one', '<input type="search" />', rect(16, 570, 308, 44)],
        ['an open box', '<dialog></dialog>', rect(0, 0, 340, 640)],
        ['a toast', '<div data-toast="timed"></div>', rect(0, 560, 340, 80)],
        ['something it only touches', '<button></button>', rect(326, 580, 14, 30)],
    ])('isn’t on %s', (_, html, box) => {
        at(html, box)
        expect(isClearSpot(floating)).toBe(false)
    })

    it('isn’t on text, but is beside it', () => {
        const p = at('<p>Full time</p>', rect(16, 560, 308, 60), rect(16, 580, 280, 20))
        expect(isClearSpot(floating)).toBe(false)
        p.textRect = rect(16, 580, 200, 20)
        expect(isClearSpot(floating)).toBe(true)
    })

    it('is clear on the free corner of a big card that is a link, but not on its text', () => {
        const card = at('<a href="/results/1">2–1</a>', rect(16, 400, 308, 230), rect(100, 450, 60, 20))
        expect(isClearSpot(floating)).toBe(true)
        card.textRect = rect(270, 600, 40, 20)
        expect(isClearSpot(floating)).toBe(false)
    })
})
