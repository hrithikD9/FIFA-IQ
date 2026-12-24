import { describe, expect, it } from 'vitest'
import { applyChange, needsReload } from './liveComments'

const c = (id, like_count = 0, extra = {}) => ({ id, body: `Comment ${id}`, like_count, is_mine: false, liked_by_me: false, ...extra })
const row = (id, like_count = 0, extra = {}) => ({ id, external_match_id: 7, user_id: 'other', body: `Comment ${id}`, like_count, ...extra })
const data = (sort, comments, { top = [], total = comments.length } = {}) => ({ sort, top, comments, total })
const insert = (r) => ({ eventType: 'INSERT', new: r, old: {} })
const update = (r) => ({ eventType: 'UPDATE', new: r, old: { id: r.id } })
const remove = (id) => ({ eventType: 'DELETE', new: {}, old: { id } })
const ids = (d) => d.comments.map((x) => x.id)
const apply = (d, ...changes) => changes.reduce((x, change) => applyChange(x, change, 'me'), d)

describe('a new comment', () => {
    it('goes on top of the newest, without the user’s id', () => {
        const d = apply(data('newest', [c(2), c(1)]), insert(row(3)))
        expect(ids(d)).toEqual([3, 2, 1])
        expect(d.total).toBe(3)
        expect(d.comments[0]).toMatchObject({ body: 'Comment 3', is_mine: false, liked_by_me: false })
        expect(JSON.stringify(d)).not.toContain('user_id')
        expect(apply(d, insert(row(4, 0, { user_id: 'me' }))).comments[0].is_mine).toBe(true) // from another tab
    })

    it('counts once, however often it arrives, and ids may arrive out of order', () => {
        const d = apply(data('newest', [c(1)]), insert(row(4)), insert(row(3)), insert(row(4)))
        expect(ids(d)).toEqual([4, 3, 1])
        expect(d.total).toBe(3)
    })

    it('goes after the liked ones among the most liked, above older ones without likes', () => {
        expect(ids(apply(data('liked', [c(1, 5), c(3, 1), c(2)]), insert(row(4))))).toEqual([1, 3, 4, 2])
        expect(ids(apply(data('liked', [c(1, 5)]), insert(row(4))))).toEqual([1, 4])
    })

    it('waits behind "Show more" if it belongs among those not loaded, but is counted once', () => {
        const d = apply(data('liked', [c(1, 5), c(3, 1)], { total: 9 }), insert(row(10)), insert(row(10)))
        expect(ids(d)).toEqual([1, 3])
        expect(d.total).toBe(10)
        // Enough likes bring it into the list.
        expect(ids(apply(d, update(row(10, 2))))).toEqual([1, 10, 3])
    })
})

describe('a changed comment', () => {
    it('keeps liked_by_me and is_mine, and its place among the newest', () => {
        const d = apply(data('newest', [c(2), c(1, 3, { liked_by_me: true })]), update(row(1, 4, { body: 'New text', edited_at: 'now' })))
        expect(ids(d)).toEqual([2, 1])
        expect(d.comments[1]).toMatchObject({ like_count: 4, liked_by_me: true, body: 'New text', edited_at: 'now' })
        expect(d.comments[1]).not.toHaveProperty('user_id')
    })

    it('moves among the most liked, and never drops out of the list', () => {
        const liked = data('liked', [c(1, 5), c(3, 1), c(2, 1)], { total: 9 })
        expect(ids(apply(liked, update(row(2, 6))))).toEqual([2, 1, 3])
        expect(ids(apply(liked, update(row(1, 0))))).toEqual([3, 2, 1])
    })

    it('keeps its text when Realtime leaves out what didn’t change', () => {
        const changed = row(1, 4)
        delete changed.body
        expect(apply(data('newest', [c(1, 3)]), update(changed)).comments[0].body).toBe('Comment 1')
    })

    it('is ignored if we don’t have it, unless likes bring it into view', () => {
        const d = data('newest', [c(9), c(8)], { top: [c(2, 5), c(1, 3)], total: 30 })
        expect(apply(d, update(row(5, 3)))).toBe(d)
        expect(needsReload(d, update(row(5, 2)))).toBe(false)
        expect(needsReload(d, update(row(5, 3)))).toBe(true) // newer than 1, so it is second now
        expect(needsReload(d, update(row(9, 50)))).toBe(false) // we have this one
        const liked = data('liked', [c(4, 9), c(3, 8), c(2, 2)], { total: 30 })
        expect(needsReload(liked, update(row(1, 2)))).toBe(false)
        expect(needsReload(liked, update(row(1, 3)))).toBe(true)
    })
})

describe('a deleted comment', () => {
    it('goes from the list, the strip and the count, once; ids of other matches change nothing', () => {
        const d = data('newest', [c(9), c(8)], { top: [c(2, 5)], total: 30 })
        expect(ids(apply(d, remove(9), remove(9)))).toEqual([8])
        expect(apply(d, remove(9), remove(9)).total).toBe(29)
        expect(apply(d, remove(2)).top).toEqual([])
        expect(apply(d, remove(12345))).toBe(d)
    })

    it('needs the server when it was in the top two and not everything is loaded', () => {
        const d = data('newest', [c(9), c(8), c(7)], { top: [c(2, 5), c(1, 4)], total: 30 })
        expect(needsReload(d, remove(2))).toBe(true)
        expect(needsReload(d, remove(9))).toBe(false)
        expect(needsReload({ ...d, total: 3 }, remove(2))).toBe(false)
    })
})
