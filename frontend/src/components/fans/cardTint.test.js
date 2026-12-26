import { describe, expect, it } from 'vitest'
import { COLOUR_NAMES, MODES, contrast, mix } from '../../utils/clubTheme'
import { cardTint } from './cardTint'

const hexes = (tint) => tint.match(/#[0-9A-F]{6}/g)
const TEXT = { dark: '#E8EAF2', light: '#262C3F' }

describe('the soft colours behind the top of a fan card', () => {
    it('are the club’s colours, in order, mixed into the card’s', () => {
        expect(cardTint({ id: 5 })).toEqual({ '--card-dark-tint': '#780E28 18% 30%, #0A3E6A 68% 80%', '--card-light-tint': '#F3A8B6 18% 30%, #A6C9E4 68% 80%' })
        expect(cardTint({ id: 1, club_colors: 'Red' })['--card-light-tint']).toMatch(/^#[0-9A-F]{6} 35% 60%$/)
    })

    it('tell Barcelona from Bayern, which are both red and blue', () => {
        for (const mode of ['dark', 'light']) {
            const [barcelona, bayern] = [81, 5].map((id) => hexes(cardTint({ id })[`--card-${mode}-tint`]))
            expect([barcelona.length, bayern.length]).toEqual([3, 2]) // Barcelona has its gold too
            expect(barcelona[0]).not.toBe(bayern[0])
        }
    })

    it('keep the text readable on every colour, also where two of them meet', () => {
        const names = Object.keys(COLOUR_NAMES)
        for (const mode of ['dark', 'light']) {
            const low = names.flatMap((a) => names.map((b) => {
                const tints = hexes(cardTint({ id: 1, club_colors: `${a} / ${b}` })[`--card-${mode}-tint`])
                return Math.min(...[0, 0.25, 0.5, 0.75, 1].map((part) => contrast(TEXT[mode], mix(tints[0], tints[1], part))))
            }))
            expect(Math.min(...low)).toBeGreaterThanOrEqual(4.5)
        }
    })

    it('show: a colour that differs from the card isn’t mixed away', () => {
        for (const mode of ['dark', 'light']) {
            for (const name of ['red', 'blue', 'yellow', 'green']) {
                expect(hexes(cardTint({ id: 1, club_colors: name })[`--card-${mode}-tint`])[0]).not.toBe(MODES[mode].surface)
            }
        }
    })
})
