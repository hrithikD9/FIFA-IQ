// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { dropStored, readStored } from './watchedMatches'

const KICKOFF = '2026-12-20T20:00:00Z'
const NOW = Date.parse(KICKOFF) - 3_600_000
const entry = (id, kickoff = KICKOFF) => ({ id, kickoff, home: 'Barça', away: 'Real Madrid', competition: 'La Liga' })
let data
const store = (list, user = 'u1') => (data[`fi-watched:${user}`] = typeof list === 'string' ? list : JSON.stringify(list))

beforeEach(() => {
    data = {}
    Object.defineProperty(window, 'localStorage', { value: { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)), removeItem: (k) => delete data[k] }, configurable: true })
})

describe('the old list of this browser', () => {
    it('is one per user', () => {
        store([entry(1), entry(2)])
        expect(readStored('u1', NOW)).toEqual([{ id: 1 }, { id: 2 }])
        expect(readStored('u2', NOW)).toEqual([])
    })

    it('gives only the id: the server knows the rest', () => {
        store([{ ...entry(1), home: '<b>x</b>' }])
        expect(readStored('u1', NOW)).toEqual([{ id: 1 }])
    })

    it('leaves out matches with a kick-off more than 7 days ago', () => {
        store([entry(1, '2026-12-12T20:00:00Z'), entry(2, '2026-12-14T20:00:00Z')])
        expect(readStored('u1', NOW)).toEqual([{ id: 2 }])
    })

    it.each(['no json', '{"a":1}', 'null', '[null, 5, {"id":"x"}, {"id":1}]'])('survives broken content: %s', (broken) => {
        store(broken)
        expect(readStored('u1', NOW)).toEqual([])
        expect(dropStored('u1', 1)).toEqual([])
    })

    it('loses one match at a time, and is gone with the last', () => {
        const later = new Date(Date.now() + 3_600_000).toISOString()
        store([entry(1, later), entry(2, later)])
        expect(dropStored('u1', 1)).toEqual([{ id: 2 }])
        expect(JSON.parse(data['fi-watched:u1'])).toHaveLength(1)
        expect(dropStored('u1', 2)).toEqual([])
        expect('fi-watched:u1' in data).toBe(false)
    })
})
