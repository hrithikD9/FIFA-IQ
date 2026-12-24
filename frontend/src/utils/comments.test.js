import { afterEach, describe, expect, it, vi } from 'vitest'
import { commentError, commentLength, commenterName, fanTag, mutedText, rememberStripHeight, stripHeight, textLang, withReplies } from './comments'

const match = { home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' }, away_team: { id: 92, name: 'Real Sociedad de Fútbol' } }

describe('comment helpers', () => {
    it('counts characters like the server', () => {
        expect(commentLength('  Visca  ')).toBe(5)
        expect(commentLength('⚽🔥')).toBe(2)
        expect(commentLength('ক'.repeat(500))).toBe(500)
        expect(commentLength(' \n ')).toBe(0)
    })

    it('says what is deleted along with a comment', () => {
        const texts = [{ reply_count: 0 }, { reply_count: 1 }, { reply_count: 3 }, { parent_id: 4, reply_count: 0 }, {}].map(withReplies)
        expect(texts).toEqual(['comment', 'comment and its 1 reply', 'comment and its 3 replies', 'reply', 'comment'])
    })

    it('tags fans of either team by its short name, and everyone else as neutral', () => {
        expect(fanTag(match, 81)).toEqual({ label: 'Barça fan', tone: 'accent' })
        expect(fanTag(match, 92)).toEqual({ label: 'Real Sociedad de Fútbol fan', tone: 'opp' }) // no short name
        for (const id of [null, undefined, 57]) expect(fanTag(match, id)).toEqual({ label: 'Neutral fan', tone: 'neutral' })
        expect(fanTag({ home_team: null, away_team: null }, null).label).toBe('Neutral fan')
    })

    it('never uses the email as a name', () => {
        const user = { id: 'abcd1234', email: 'secret@x.io' }
        expect(commenterName({ ...user, fullName: '  Dipto  Dev Nath ' })).toBe('Dipto Dev Nath')
        for (const fullName of [null, '', 'x', 'n'.repeat(61), 5]) expect(commenterName({ ...user, fullName })).toBe('Fan abcd')
    })

    it('marks Bangla text', () => {
        expect(textLang('খুব ভালো match')).toBe('bn')
        expect(textLang('Visca Barça')).toBeUndefined()
    })

    it('shows the server’s message, or a friendly one', () => {
        expect(commentError({ status: 429, body: { detail: 'Wait.' } })).toBe('Wait.')
        expect(commentError(new TypeError('Failed to fetch'))).toMatch(/couldn’t reach the server/)
        expect(commentError({ status: 422, body: { detail: [{ msg: 'x' }] } })).toBe('Something went wrong. Please try again.')
        expect(commentError({ status: 502, body: null })).toBe('Something went wrong. Please try again.')
    })
})

describe('what a muted person sees', () => {
    const NOW = Date.parse('2026-12-25T12:00:00Z')
    const after = (minutes) => mutedText(new Date(NOW + minutes * 60_000).toISOString(), NOW)

    // The same cases as in backend/tests/test_mutes.py.
    it.each([
        [0.1, '1 minute'], [1, '1 minute'], [20, '20 minutes'], [59, '59 minutes'], [60, '1 hour'], [89, '1 hour'], [90, '2 hours'],
        [185, '3 hours'], [24 * 60, '24 hours'], [47 * 60, '47 hours'], [48 * 60, '2 days'], [6.6 * 24 * 60, '7 days'], [7 * 24 * 60, '7 days'],
    ])('after %s minutes: %s', (minutes, text) => {
        expect(after(minutes)).toBe(`A moderator has paused your commenting. You can post again in about ${text}.`)
    })

    it('is nothing when the mute is over, or there is none', () => {
        expect([after(0), after(-5), mutedText(null, NOW), mutedText(undefined, NOW)]).toEqual([null, null, null, null])
    })
})

describe('the remembered height of the strip', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('is kept for the last 100 matches, and 0 forgets one', () => {
        const data = new Map()
        vi.stubGlobal('window', { localStorage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) } })
        for (let id = 1; id <= 101; id += 1) rememberStripHeight(id, 200 + id)
        expect([stripHeight(1), stripHeight(2), stripHeight(101), stripHeight(500)]).toEqual([0, 202, 301, 0])
        rememberStripHeight(2, 0)
        expect(stripHeight(2)).toBe(0)
    })

    it('is 0 when the browser blocks storage or it holds something else', () => {
        vi.stubGlobal('window', { get localStorage() { throw new Error('blocked') } })
        rememberStripHeight(1, 200)
        expect(stripHeight(1)).toBe(0)
        vi.stubGlobal('window', { localStorage: { getItem: () => '{oops' } })
        expect(stripHeight(1)).toBe(0)
    })
})
