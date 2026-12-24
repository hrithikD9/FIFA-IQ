import { describe, expect, it } from 'vitest'
import { commentError, commentLength, commenterName, fanTag, textLang } from './comments'

const match = { home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' }, away_team: { id: 92, name: 'Real Sociedad de Fútbol' } }

describe('comment helpers', () => {
    it('counts characters like the server', () => {
        expect(commentLength('  Visca  ')).toBe(5)
        expect(commentLength('⚽🔥')).toBe(2)
        expect(commentLength('ক'.repeat(500))).toBe(500)
        expect(commentLength(' \n ')).toBe(0)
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
