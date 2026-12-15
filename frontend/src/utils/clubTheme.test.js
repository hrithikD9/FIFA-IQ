import { describe, expect, it } from 'vitest'
import { CLUB_OVERRIDES, COLOUR_NAMES, MODES, clubTheme, contrast, mix, parseClubColours, pickAccent, textOn } from './clubTheme'

const SURFACE = '#131622'
const BG = '#0B0D14'

// Every clubColors value football-data.org sent for the 14 demo clubs, plus other shapes we have seen.
const REAL = [
    'Red / Navy Blue / Orange', 'White / Purple', 'Red / White', 'Sky Blue / White', 'Royal Blue / White',
    'Red / White / Blue', 'Red / Blue / White', 'White / Black', 'Blue / Black', 'Red / Black', 'Black / Yellow',
    'Navy Blue / White', 'Green / White', 'Claret / Sky Blue', 'Maroon / White', 'Purple / White', 'Gold / Black',
    'Orange / Black', 'Crimson / White', 'Violet / White', 'Brown / White', 'Dark Blue / White', 'Light Blue / White',
] // prettier-ignore

/** Every promise the theme makes about readability, in both themes. */
const expectReadable = (theme) => {
    for (const [name, mode] of Object.entries(MODES)) {
        const v = (key) => theme[`--club-${name}-${key}`]
        expect(contrast(v('accent'), v('on-accent'))).toBeGreaterThanOrEqual(4.5) // text on buttons, the active tab, chat bubbles
        expect(Math.min(contrast(v('accent'), mode.surface), contrast(v('accent'), mode.bg))).toBeGreaterThanOrEqual(3) // a fill on the page
        expect(contrast(v('accent-text'), mix(mode.surface, v('accent'), 0.15))).toBeGreaterThanOrEqual(4.5) // accent text on a tint
        expect(contrast(v('accent-hover'), v('on-accent'))).toBeGreaterThanOrEqual(4.5) // hovered button
        for (const [, colour] of v('band').matchAll(/(#[0-9A-F]{6}) /g)) {
            expect(contrast(colour, mode.surface)).toBeGreaterThanOrEqual(1.5) // every band block shows on the card
        }
    }
}

describe('parseClubColours', () => {
    it('maps football-data colour names to hex, in order', () => {
        expect(parseClubColours('Red / Navy Blue / Orange')).toEqual([COLOUR_NAMES.red, COLOUR_NAMES['navy blue'], COLOUR_NAMES.orange])
    })

    it('ignores case, extra spaces and other separators', () => {
        expect(parseClubColours('  sky   BLUE,white & Claret and gold ')).toEqual(
            [COLOUR_NAMES['sky blue'], COLOUR_NAMES.white, COLOUR_NAMES.claret, COLOUR_NAMES.gold],
        )
    })

    it('skips names it does not know, and anything that is not text', () => {
        expect(parseClubColours('Tartan / Red')).toEqual([COLOUR_NAMES.red])
        expect(parseClubColours('Tartan')).toEqual([])
        expect(parseClubColours(null)).toEqual([])
        expect(parseClubColours(undefined)).toEqual([])
        expect(parseClubColours(42)).toEqual([])
    })

    it('knows every colour name in the real data', () => {
        for (const value of REAL) {
            expect(parseClubColours(value)).toHaveLength(value.split('/').length)
        }
    })
})

describe('textOn', () => {
    it('picks white on dark colours and near-black on light ones', () => {
        expect(textOn('#C8102E')).toBe('#FFFFFF') // Liverpool red
        expect(textOn('#034694')).toBe('#FFFFFF') // Chelsea blue
        expect(textOn('#FDE100')).toBe('#11152A') // Dortmund yellow
        expect(textOn('#6CABDD')).toBe('#11152A') // sky blue
        expect(textOn('#FFFFFF')).toBe('#11152A')
    })
})

describe('pickAccent', () => {
    it('uses white only as a detail: the next colour is the accent', () => {
        expect(pickAccent(['#FFFFFF', '#5B2C83'])).not.toBe('#FFFFFF')
        expect(pickAccent(['#FFFFFF'])).toBeNull()
    })

    it('lightens a colour that is too close to our dark background', () => {
        const navy = pickAccent([COLOUR_NAMES['navy blue']])
        expect(navy).not.toBe(COLOUR_NAMES['navy blue'])
        expect(Math.min(contrast(navy, SURFACE), contrast(navy, BG))).toBeGreaterThanOrEqual(3)
        const black = pickAccent([COLOUR_NAMES.black])
        expect(Math.min(contrast(black, SURFACE), contrast(black, BG))).toBeGreaterThanOrEqual(3)
    })

    it('uses the next colour when the first is too dark and the next one stands out', () => {
        expect(pickAccent([COLOUR_NAMES.claret, COLOUR_NAMES['sky blue']])).toBe(COLOUR_NAMES['sky blue'])
    })

    it('keeps a colour that already works unchanged', () => {
        expect(pickAccent(['#C8102E'])).toBe('#C8102E')
        expect(pickAccent(['#FDE100'])).toBe('#FDE100')
    })

    it('nudges a red that neither text colour can read on to a shade white text can', () => {
        const red = pickAccent(['#EF0107']) // Arsenal red: white 3.9:1, near-black 4.4:1
        expect(textOn(red)).toBe('#FFFFFF')
        expect(contrast(red, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
    })
})

describe('clubTheme', () => {
    it('uses the hand-tuned colours for the demo clubs', () => {
        const barca = clubTheme({ id: 81, club_colors: 'Red / Navy Blue / Orange' })
        expect(barca['--club-primary']).toBe('#A50044') // garnet
        expect(barca['--club-secondary']).toBe('#004D98') // blue
        expect(barca['--club-dark-accent']).toBe('#D11A5C')
        const madrid = clubTheme({ id: 86, club_colors: 'White / Purple' })
        expect(madrid['--club-primary']).toBe('#FFFFFF')
        expect(madrid['--club-dark-accent']).toBe('#FEBE10') // gold, not white
        expect(clubTheme({ id: 109 })['--club-dark-accent']).toBe('#C9CDD4') // Juventus: silver
        expect(clubTheme({ id: 64 })['--club-dark-accent']).toBe('#C8102E') // Liverpool red
    })

    it('sets only club variables: index.css maps them onto our accent tokens per theme', () => {
        const theme = clubTheme({ id: 64 })
        expect(Object.keys(theme).every((k) => k.startsWith('--club-'))).toBe(true) // text, cards, backgrounds and links keep our theme
        for (const name of ['dark', 'light']) {
            for (const key of ['accent', 'on-accent', 'accent-text', 'accent-hover', 'band']) expect(theme[`--club-${name}-${key}`]).toBeTruthy()
        }
    })

    it('keeps a hand-picked accent where it works, else picks from the club colours for light', () => {
        expect(clubTheme({ id: 81 })['--club-light-accent']).toBe('#D11A5C') // Barcelona's garnet works on white too
        expect(clubTheme({ id: 86 })['--club-light-accent']).toBe('#5B2C83') // Real Madrid: gold is too faint on white, purple
        expect(clubTheme({ id: 109 })['--club-light-accent']).toBe('#111111') // Juventus: black on white
        expect(clubTheme({ id: 4 })['--club-light-accent']).toBe('#111111') // Dortmund: yellow is too faint on white
        expect(clubTheme({ id: 64 })['--club-light-accent']).toBe('#C8102E') // Liverpool red works in both
    })

    it('uses clubColors for any other club', () => {
        const theme = clubTheme({ id: 999001, club_colors: 'Green / White' })
        expect(theme['--club-primary']).toBe(COLOUR_NAMES.green)
        expect(theme['--club-secondary']).toBe(COLOUR_NAMES.white)
    })

    it('falls back to our normal theme without usable colours, and never throws', () => {
        expect(clubTheme({ id: 999002, club_colors: null })).toBeNull()
        expect(clubTheme({ id: 999003, club_colors: '' })).toBeNull()
        expect(clubTheme({ id: 999004, club_colors: 'Tartan / Plaid' })).toBeNull()
        expect(clubTheme({ id: 999005, club_colors: 'White' })).toBeNull() // only white: no accent to use
        expect(clubTheme(null)).toBeNull()
        expect(clubTheme(undefined)).toBeNull()
        expect(clubTheme({ id: 999006, club_colors: { odd: true } })).toBeNull()
    })

    it('draws the hero band as solid blocks that all show on the card', () => {
        const juve = clubTheme({ id: 109 })['--club-dark-band']
        expect(juve).toMatch(/^#FFFFFF 0% 50%, #[0-9A-F]{6} 50% 100%$/)
        const black = juve.match(/, (#[0-9A-F]{6})/)[1]
        expect(black).not.toBe('#111111') // lifted from black
        expect(contrast(black, SURFACE)).toBeGreaterThanOrEqual(1.5)
        expect(clubTheme({ id: 81 })['--club-dark-band']).toBe('#A50044 0% 33.33%, #004D98 33.33% 66.67%, #EDBB00 66.67% 100%')
        expect(clubTheme({ id: 109 })['--club-light-band']).toMatch(/^#(?!FFFFFF)[0-9A-F]{6} 0% 50%, #111111 50% 100%$/) // white darkened on white
    })

    it('is readable for every demo club and every real colour combination', () => {
        for (const id of Object.keys(CLUB_OVERRIDES)) expectReadable(clubTheme({ id: Number(id) }))
        for (const value of REAL) expectReadable(clubTheme({ id: 999100, club_colors: value }))
    })
})
