// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isClearSpot } from './clearSpot'

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
const button = rect(276, 576, 48, 48)
let floating, under

const at = (html, box) => {
    const holder = document.createElement('div')
    holder.innerHTML = html
    const el = holder.firstElementChild
    el.getBoundingClientRect = () => box
    under = [...under, el]
}

beforeEach(() => {
    under = []
    floating = document.createElement('a')
    floating.href = '/community'
    floating.textContent = 'x'
    floating.getBoundingClientRect = () => button
    // jsdom has no layout.
    document.elementsFromPoint = (x, y) => [floating, ...under.filter((el) => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom }), document.body]
})
afterEach(() => delete document.elementsFromPoint)

describe('isClearSpot', () => {
    it('is clear on the page itself', () => expect(isClearSpot(floating)).toBe(true))

    it.each([
        ['a button', '<button></button>', rect(300, 600, 40, 40)],
        ['a wide button', '<button></button>', rect(16, 580, 308, 48)],
        ['a link', '<a href="/x"></a>', rect(280, 580, 60, 20)],
        ['a switch', '<div role="switch"></div>', rect(280, 580, 44, 24)],
        ['a field', '<input type="search" />', rect(16, 570, 308, 44)],
        ['a big text field', '<textarea></textarea>', rect(16, 400, 308, 230)],
        ['an open box', '<dialog></dialog>', rect(0, 0, 340, 640)],
        ['an open menu', '<div role="menu"></div>', rect(100, 400, 240, 240)],
        ['a toast', '<div data-toast="timed"></div>', rect(0, 560, 340, 80)],
        ['something it only touches', '<button></button>', rect(326, 580, 14, 30)],
    ])('gives way to %s', (_, html, box) => {
        at(html, box)
        expect(isClearSpot(floating)).toBe(false)
    })

    it.each([
        ['text', '<p>Full time</p>', rect(16, 560, 308, 60)],
        ['a crest', '<img alt="" />', rect(300, 560, 40, 40)],
        ['a whole card that is a link', '<a href="/results/1">2–1</a>', rect(16, 400, 308, 230)],
    ])('may be over %s', (_, html, box) => {
        at(html, box)
        expect(isClearSpot(floating)).toBe(true)
    })

    it('looks where it would be after moving up', () => {
        at('<button></button>', rect(16, 580, 308, 44)) // the button's top is at 576
        expect(isClearSpot(floating, 40)).toBe(false)
        expect(isClearSpot(floating, 60)).toBe(true)
    })
})
