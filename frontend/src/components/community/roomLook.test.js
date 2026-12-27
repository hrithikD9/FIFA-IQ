import { describe, expect, it } from 'vitest'
import { CLUB_OVERRIDES, COLOUR_NAMES, contrast, mix } from '../../utils/clubTheme'
import { matchLook, roomLook } from './roomLook'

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

describe.each(['dark', 'light'])('the header of a match room in %s mode', (mode) => {
    it('goes from the one club’s colour to the other’s, on the site’s colours', () => {
        const [barca, bayern] = [{ id: 81 }, { id: 5 }]
        const { style, ...rest } = matchLook(barca, bayern)
        const soft = (club) => roomLook(club).style[`--room-${mode}-bubble`]
        expect(style[`--room-${mode}-header`]).toBe(`linear-gradient(90deg, ${soft(barca)}, ${soft(bayern)})`)
        expect(style).toMatchObject(roomLook(null).style)
        expect(rest).toEqual({})
    })

    it('is readable everywhere between any two colours', () => {
        // Not 4.5: a mixed colour is rounded to whole numbers.
        const softs = [...new Set(LOOKS.map(([, style]) => style[`--room-${mode}-bubble`]))]
        const hard = softs.flatMap((a) => softs.flatMap((b) => [0.25, 0.5, 0.75].map((at) => mix(a, b, at)).filter((c) => TEXT[mode].some((text) => contrast(text, c) < 4.48)).map(() => [a, b])))
        expect(softs.length).toBeGreaterThan(10)
        expect(hard).toEqual([])
    })
})

const chroma = (hex) => Math.max(...rgb(hex)) - Math.min(...rgb(hex))
const GREYS = ['black', 'white', 'grey', 'gray', 'silver', 'cream']

it('is never grey if the club has a real colour, in any order', () => {
    const others = names.filter((n) => !GREYS.includes(n))
    const mixed = GREYS.flatMap((g) => others.flatMap((c) => [`${g} / ${c}`, `${c} / ${g}`, `white / black / ${c}`, `black / white / ${c}`]))
    const page = (club_colors, mode) => roomLook({ id: 1, club_colors }).style[`--room-${mode}-page`]
    const greyInTheDark = GREYS.map((g) => page(`black / ${g}`, 'dark'))
    expect(mixed.filter((c) => chroma(page(c, 'light')) < 3 || greyInTheDark.includes(page(c, 'dark')))).toEqual([])
})

it('Dortmund is a soft yellow in light mode; Newcastle and Juventus, only black and white, stay grey', () => {
    const page = (club) => rgb(roomLook(club).style['--room-light-page'])
    const [r, g, b] = page({ id: 4 })
    expect([r > 250, g > 245, b < 225]).toEqual([true, true, true])
    for (const club of [{ id: 67, club_colors: 'Black / White' }, { id: 109 }]) expect(new Set(page(club)).size).toBe(1)
})

it('leaves the clubs’ colours on other pages alone, and General in the site’s', () => {
    roomLook({ id: 81 })
    expect(CLUB_OVERRIDES[81].accent).toBe('#D11A5C')
    expect(roomLook({ id: 81 })).toMatchObject({ 'data-club-theme': 'on', style: { '--club-light-accent': '#A50044' } })
    for (const club of [null, { id: 1, club_colors: null }]) expect(roomLook(club)).not.toHaveProperty('data-club-theme')
})
