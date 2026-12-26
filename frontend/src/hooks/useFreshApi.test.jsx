// @vitest-environment jsdom
import React, { useEffect } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFreshApi } from './useFreshApi'

const ROWS = [{ id: 1, text: 'one' }, { id: 2, text: 'two' }, { id: 3, text: 'three' }]
let load, visibility, query // what the hook returned last
const drawn = vi.fn((q) => (query = q))

const List = () => {
    const q = useFreshApi('rows', load, 'rows', 'id')
    useEffect(() => {
        drawn(q)
    })
    return (
        <div data-list="rows">
            {q.error && <button onClick={q.reload}>Try again</button>}
            <ul>
                {q.data?.rows.map((r) => (
                    <li key={r.id} data-row={r.id}>
                        {r.text} <input aria-label={`Name ${r.id}`} defaultValue={r.text} />
                    </li>
                ))}
            </ul>
        </div>
    )
}
const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))
const show = async (value) => {
    visibility = value
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
}
const answer = (...rows) => load.mockImplementation(async () => ({ rows: structuredClone(rows) }))
const texts = () => screen.queryAllByRole('listitem').map((li) => li.textContent.trim())
const field = (id) => screen.getByRole('textbox', { name: `Name ${id}` })
const start = async () => {
    render(
        <>
            <List />
            <button>Elsewhere</button>
        </>,
    )
    await wait(0)
}

beforeEach(() => {
    vi.useFakeTimers()
    visibility = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    load = vi.fn()
    answer(...ROWS)
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('useFreshApi', () => {
    it('asks once a minute while the tab is visible, and at once when it is visible again', async () => {
        await start()
        await wait(59_000)
        expect(load).toHaveBeenCalledTimes(1)
        await wait(1000)
        expect(load).toHaveBeenCalledTimes(2)
        await wait(60_000)
        expect(load).toHaveBeenCalledTimes(3)
        await show('hidden')
        await wait(600_000)
        expect(load).toHaveBeenCalledTimes(3)
        await show('visible')
        expect(load).toHaveBeenCalledTimes(4)
        await wait(59_000)
        expect(load).toHaveBeenCalledTimes(4)
        await wait(1000)
        expect(load).toHaveBeenCalledTimes(5)
        await wait(30_000)
        await show('visible')
        expect(load).toHaveBeenCalledTimes(6)
        await wait(59_000) // a minute from then
        expect(load).toHaveBeenCalledTimes(6)
    })

    it('one check at a time, and none while it is loaded anyway', async () => {
        await start()
        load.mockImplementation(() => new Promise(() => {}))
        await wait(60_000)
        await show('visible')
        await wait(120_000)
        expect(load).toHaveBeenCalledTimes(2)
        await act(async () => query.reload())
        expect(load).toHaveBeenCalledTimes(3)
    })

    it('waits for a load that is running', async () => {
        load.mockImplementation(() => new Promise(() => {}))
        await start()
        await show('visible')
        await wait(60_000)
        expect(load).toHaveBeenCalledTimes(1)
    })

    it('stops when the page is left, also during a check', async () => {
        const { unmount } = render(<List />)
        await wait(0)
        unmount()
        await wait(120_000)
        expect(load).toHaveBeenCalledTimes(1)

        const second = render(<List />)
        await wait(0)
        let end
        load.mockImplementation((signal) => new Promise((r) => (end = Object.assign(r, { signal }))))
        await wait(60_000)
        second.unmount()
        expect(end.signal.aborted).toBe(true)
        end({ rows: ROWS })
        await wait(120_000)
        expect(load).toHaveBeenCalledTimes(3)
    })

    it('draws nothing again if nothing changed', async () => {
        await start()
        const [before, data] = [drawn.mock.calls.length, query.data]
        await wait(180_000)
        expect(load).toHaveBeenCalledTimes(4)
        expect(drawn).toHaveBeenCalledTimes(before)
        expect(query.data).toBe(data)
    })

    it('is quiet; rows keep their place and, if unchanged, their object; new ones come last', async () => {
        await start()
        const [one, , three] = query.data.rows
        let resolve
        load.mockImplementation(() => new Promise((r) => (resolve = r)))
        await wait(60_000)
        expect(query.loading).toBe(false)
        await act(async () => resolve({ rows: [{ id: 4, text: 'four' }, ROWS[2], { id: 2, text: 'TWO' }, ROWS[0]] }))
        expect(texts()).toEqual(['one', 'TWO', 'three', 'four'])
        expect(query.data.rows[0]).toBe(one)
        expect(query.data.rows[2]).toBe(three)
        answer(ROWS[2])
        await wait(60_000)
        expect(texts()).toEqual(['three'])
    })

    it('leaves what is typed, the focus, and the row the user is in', async () => {
        await start()
        field(2).focus()
        fireEvent.change(field(2), { target: { value: 'My name' } })
        const input = field(2)
        answer({ id: 5, text: 'five' }, { id: 2, text: 'TWO' })
        await wait(60_000)
        expect([field(2), field(2).value, document.activeElement]).toEqual([input, 'My name', input])
        expect(texts()).toEqual(['TWO', 'five'])
        answer({ id: 5, text: 'five' }) // someone else decided it
        await wait(60_000)
        expect([texts(), document.activeElement, field(2).value]).toEqual([['TWO', 'five'], input, 'My name'])
        screen.getByRole('button', { name: 'Elsewhere' }).focus()
        await wait(60_000)
        expect(texts()).toEqual(['five'])
    })

    it('a check that fails changes nothing, and the next one counts', async () => {
        await start()
        load.mockRejectedValueOnce(new Error('503'))
        await wait(60_000)
        expect([texts(), query.error]).toEqual([['one', 'two', 'three'], null])
        answer(ROWS[0])
        await wait(60_000)
        expect(texts()).toEqual(['one'])
    })

    it('recovers from a failed first load, but not while the user is at “Try again”', async () => {
        load.mockRejectedValueOnce(new Error('503'))
        await start()
        const retry = screen.getByRole('button', { name: 'Try again' })
        retry.focus()
        await wait(60_000)
        expect(document.activeElement).toBe(retry)
        screen.getByRole('button', { name: 'Elsewhere' }).focus()
        await wait(60_000)
        expect([texts().length, query.error]).toEqual([3, null])
    })

    it('drops an answer that is older than a reload', async () => {
        await start()
        const slow = []
        const hold = () => load.mockImplementationOnce(() => new Promise((r) => slow.push(r)))
        hold()
        await wait(60_000)
        answer(ROWS[0])
        await act(async () => query.reload())
        await wait(0)
        await act(async () => slow[0]({ rows: ROWS })) // after the reload
        expect(texts()).toEqual(['one'])

        hold()
        await wait(60_000)
        hold()
        await act(async () => query.reload())
        expect(query.loading).toBe(true)
        await act(async () => slow[1]({ rows: ROWS })) // during it
        expect(texts()).toEqual(['one'])
        await act(async () => slow[2]({ rows: [] }))
        expect(texts()).toEqual([])
    })

    it('a reload replaces what the checks brought', async () => {
        await start()
        answer(ROWS[0], ROWS[1])
        await wait(60_000)
        answer(ROWS[1], ROWS[0])
        await act(async () => query.reload())
        await wait(0)
        expect(texts()).toEqual(['two', 'one'])
    })
})
