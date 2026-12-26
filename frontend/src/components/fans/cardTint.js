import { CLUB_OVERRIDES, MODES, contrast, mix, parseClubColours } from '../../utils/clubTheme'

const TEXT = { dark: '#E8EAF2', light: '#262C3F' } // fi-text (index.css), the weakest text on the tint
const MOST = { dark: 0.5, light: 0.35 } // of the club's colour in the card's
const READABLE = 5 // a little over AA (4.5): where two colours meet it can be darker than both

const soften = (colour, mode) => {
    for (let amount = MOST[mode]; ; amount -= 0.05) {
        const soft = mix(MODES[mode].surface, colour, Math.max(amount, 0))
        if (amount <= 0 || contrast(TEXT[mode], soft) >= READABLE) return soft
    }
}

/** CSS variables with the soft colours behind the top of a fan card, side by side like the club's band: a set per theme. */
export const cardTint = (club) => {
    const colours = CLUB_OVERRIDES[club.id]?.colours ?? parseClubColours(club.club_colors)
    const at = (part) => `${Math.round((part * 100) / colours.length)}%`
    const tint = (mode) => colours.map((c, i) => `${soften(c, mode)} ${at(i + 0.35)} ${at(i + 0.6)}`).join(', ')
    return { '--card-dark-tint': tint('dark'), '--card-light-tint': tint('light') }
}
