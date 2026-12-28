// @vitest-environment jsdom
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useKeepLastInPlace } from './useKeepLastInPlace'

// jsdom has no layout: the last part of the page is at `top`.
let top
const Page = () => (
    <div ref={useKeepLastInPlace()}>
        <p>Above</p>
        <p data-last="">Comments</p>
    </div>
)
const grows = (rerender, by) => {
    top += by
    rerender(<Page />)
}

beforeEach(() => {
    window.scrollBy = vi.fn(({ top: by }) => (top -= by))
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
        return { top: 'last' in this.dataset ? top : 0 }
    })
})
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it.each([
    ['on the screen', 300, 1],
    ['above it, being read further down', -900, 1],
    ['still below it', 5000, 0], // someone reads what is above: that must not move
])('the comments are %s', (_, at, times) => {
    top = at
    const { rerender } = render(<Page />)
    grows(rerender, 120)
    grows(rerender, 0)
    expect(window.scrollBy).toHaveBeenCalledTimes(times)
    expect(top).toBe(times ? at : at + 120)
})

it('leaves it to a browser that does it itself', () => {
    vi.stubGlobal('CSS', { supports: () => true })
    top = 300
    const { rerender } = render(<Page />)
    grows(rerender, 120)
    expect(window.scrollBy).not.toHaveBeenCalled()
})
