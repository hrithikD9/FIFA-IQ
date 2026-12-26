import { describe, expect, it } from 'vitest'
import { EMPTY_ROOM, newestId, withAnswers, withChanges, withLatest, withOlder, withReactions } from './roomMessages'

const NONE = new Set()
const m = (id, arrival) => ({ id, body: `#${id}`, ...(arrival && { arrival }) })
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => m(from + i))
const answer = (messages, more = false) => ({ room: { id: 1 }, messages, more, muted_until: null })
const ids = (state) => state.messages.map((x) => x.id)
const opened = (messages, more) => withLatest(EMPTY_ROOM, answer(messages, more), 0, NONE)

describe('loading the latest messages', () => {
    it('fills an empty room, and remembers where it was opened', () => {
        expect(opened(range(5, 7), true)).toEqual({ room: { id: 1 }, messages: range(5, 7), more: true, mutedUntil: null, opened: 7 })
        expect(withLatest(opened(range(5, 7)), answer(range(5, 9)), 0, NONE).opened).toBe(7)
        expect(opened([])).toMatchObject({ messages: [], opened: 0 })
    })

    it('drops what was deleted, keeps the older pages, and never shows one twice', () => {
        const state = withOlder(opened(range(51, 100), true), answer(range(1, 50)), 51, NONE)
        const after = withLatest(state, answer([...range(55, 70), ...range(72, 105)], true), 0, NONE)
        expect(ids(after)).toEqual([...range(1, 54), ...range(55, 70), ...range(72, 105)].map((x) => x.id))
        expect(after.more).toBe(false) // as for the oldest page we have
    })

    it('drops older ones too when the answer has all there is', () => {
        expect(ids(withLatest(opened(range(1, 9)), answer([m(4), m(9)]), 0, NONE))).toEqual([4, 9])
    })

    it('keeps what came live after it was asked for, not what is gone since', () => {
        const state = withChanges(opened(range(1, 3)), [m(4), m(5)], NONE, 6)
        expect(ids(withLatest(state, answer(range(1, 3)), 5, NONE))).toEqual([1, 2, 3, 4, 5])
        expect(ids(withLatest(state, answer(range(1, 3)), 6, NONE))).toEqual([1, 2, 3])
        expect(ids(withLatest(state, answer(range(1, 5)), 5, new Set([2, 5])))).toEqual([1, 3, 4])
        const late = withChanges(opened([m(1), m(9)], true), [m(3)], NONE, 6) // saved before 9, but sent after it
        expect(ids(withLatest(late, answer([m(8), m(9)], true), 5, NONE))).toEqual([1, 3, 8, 9])
    })

    it('starts over when there is a gap that isn’t loaded', () => {
        const after = withLatest(withChanges(opened(range(1, 50)), [m(201)], NONE, 3), answer(range(151, 200), true), 2, NONE)
        expect([ids(after)[0], ids(after).at(-1), after.messages.length, after.more]).toEqual([151, 201, 51, true])
        expect(newestId(after.messages, 2)).toBe(200)
    })
})

it('adds, replaces and removes single messages in order', () => {
    const state = withChanges(opened([m(1), m(4)]), [m(3)], NONE, 1)
    expect(ids(state)).toEqual([1, 3, 4])
    expect(withChanges(state, [{ ...m(3), is_mine: true }], NONE, 2).messages[1]).toEqual({ ...m(3), is_mine: true, arrival: 2 })
    expect(ids(withChanges(state, [], new Set([1, 3]), 3))).toEqual([4])
    expect(ids(withChanges(state, [m(9)], new Set([9]), 3))).toEqual([1, 3, 4]) // its removal was faster
})

it('adds an older page only where it fits', () => {
    const state = opened(range(10, 12), true)
    expect(ids(withOlder(state, answer(range(7, 9)), 10, new Set([8])))).toEqual([7, 9, 10, 11, 12])
    expect(withOlder(state, answer(range(1, 3)), 4, NONE)).toBe(state)
})

describe('messages as the server shows them now', () => {
    const state = opened([m(10), m(12)], true)

    it('change where they are, and one that was hidden comes back in its place', () => {
        const after = withAnswers(state, [{ ...m(12), hidden_reports: 3 }, m(11), m(14)], 4)
        expect(ids(after)).toEqual([10, 11, 12, 14])
        expect(after.messages.map((x) => [x.hidden_reports, x.arrival])).toEqual([[undefined, undefined], [undefined, 4], [3, undefined], [undefined, 4]])
    })

    it('one from an older page that isn’t loaded stays out: it comes with that page', () => {
        expect(ids(withAnswers(state, [m(3)], 4))).toEqual([10, 12])
        expect(ids(withAnswers({ ...state, more: false }, [m(3)], 4))).toEqual([3, 10, 12])
        expect(ids(withAnswers(EMPTY_ROOM, [m(3)], 4))).toEqual([3])
    })
})

it('my own reaction replaces the one before, or takes it away', () => {
    const state = opened([{ ...m(1), reactions: { ball: 1 }, my_reactions: ['ball'] }])
    const mine = (own) => withReactions(state, { 1: { wow: 1 } }, 1, own).messages[0].my_reactions
    expect([mine({ emoji: 'wow', on: true }), mine({ emoji: 'ball', on: false }), mine()]).toEqual([['wow'], [], ['ball']])
})
