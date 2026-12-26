import { describe, expect, it } from 'vitest'
import { CLUB_OVERRIDES, COLOUR_NAMES, contrast } from '../../utils/clubTheme'
import { roomLook } from './roomLook'

const TEXT = { dark: ['#E8EAF2', '#9AA1B5'], light: ['#262C3F', '#596178'] } // fi-text and fi-muted
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const names = Object.keys(COLOUR_NAMES)
const CLUBS = [null, ...Object.keys(CLUB_OVERRIDES).map((id) => ({ id: Number(id) })), ...names.flatMap((a) => names.map((b) => ({ id: 1, club_colors: `${a} / ${b}` })))]
const LOOKS = CLUBS.map((club) => [club?.club_colors ?? club?.id ?? 'General', roomLook(club).style])

describe.each(['dark', 'light'])('a room in %s mode', (mode) => {
    const of = (club, part) => roomLook(club).style[`--room-${mode}-${part}`]

    it('is readable for any club colours', () => {
        const hard = LOOKS.flatMap(([club, style]) => {
            const [name, page, bubble] = ['name', 'page', 'bubble'].map((part) => style[`--room-${mode}-${part}`])
            const pairs = [...TEXT[mode], name].flatMap((text) => [[text, page], [text, bubble]])
            const own = style[`--club-${mode}-accent`]
            if (own) pairs.push([own, style[`--club-${mode}-on-accent`]]) // the user's own messages, and buttons
            return pairs.filter(([a, b]) => contrast(a, b) < 4.5).map((pair) => [club, ...pair])
        })
        expect(hard).toEqual([])
    })

    it('tells Barcelona (soft blue, garnet) from Bayern (pale red, no blue)', () => {
        for (const place of ['page', 'bubble']) {
            const [barca, bayern] = [81, 5].map((id) => rgb(of({ id }, place)))
            expect(barca[2]).toBeGreaterThan(barca[0] + 5)
            expect(bayern[0]).toBeGreaterThan(bayern[2] + 5)
        }
        expect(of({ id: 81 }, 'band')).toBe('linear-gradient(90deg, #A50044 0% 50%, #004D98 50% 100%)')
        expect(of({ id: 5 }, 'band')).toBe('linear-gradient(90deg, #DC052D 0% 50%, #FFFFFF 50% 100%)')
    })
})

it('leaves the clubs’ colours on other pages alone, and General in the site’s', () => {
    roomLook({ id: 81 })
    expect(CLUB_OVERRIDES[81].accent).toBe('#D11A5C')
    expect(roomLook({ id: 81 })).toMatchObject({ 'data-club-theme': 'on', style: { '--club-light-accent': '#A50044' } })
    for (const club of [null, { id: 1, club_colors: null }]) expect(roomLook(club)).not.toHaveProperty('data-club-theme')
})
