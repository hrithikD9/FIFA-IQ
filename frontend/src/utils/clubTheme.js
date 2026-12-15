/*
 * A club page's accent theme from its colours: football-data.org's `clubColors`
 * ("Red / Navy Blue / Orange"), or a hand-tuned entry for the clubs we demo.
 *
 * clubTheme(team) returns CSS variables for the page wrapper, or null (normal theme).
 * Only the accent changes: the fi-accent tokens are pointed at a club colour that is
 * checked for contrast, so text, cards and backgrounds stay as they are.
 *   --club-primary, --club-secondary   the raw colours, for decoration only (the hero band): some club
 *                                      colours are mid-tones no text colour reaches AA on
 *   --club-accent, --club-on-accent    the accent (fills, borders) and text on it, AA 4.5:1
 */

// Common football colour names (every name in football-data's clubColors we have seen, and a few more).
export const COLOUR_NAMES = {
    white: '#FFFFFF',
    black: '#111111',
    red: '#D71920',
    blue: '#1E5BC6',
    'navy blue': '#1B2A57',
    navy: '#1B2A57',
    'dark blue': '#1A2F6B',
    'royal blue': '#1D4BB8',
    'sky blue': '#6CABDD',
    'light blue': '#7FB8E6',
    green: '#138A43',
    'dark green': '#0B5D2E',
    'light green': '#5DBB63',
    yellow: '#FFD100',
    orange: '#F47A20',
    gold: '#D4A62A',
    amber: '#FFB000',
    purple: '#5B2C83',
    violet: '#6A3FA0',
    maroon: '#7A1F2B',
    claret: '#7A263A',
    burgundy: '#800020',
    garnet: '#A50044',
    crimson: '#B0122B',
    brown: '#6B4226',
    grey: '#8A8F98',
    gray: '#8A8F98',
    silver: '#C0C4CC',
    pink: '#E85A9B',
    turquoise: '#1FB5AD',
    cream: '#F3E9D2',
}

// Hand-tuned colours for the clubs we demo, by football-data.org team id: [primary, secondary, detail?].
// `accent` is set only where the automatic pick wouldn't look like the club.
export const CLUB_OVERRIDES = {
    81: { name: 'FC Barcelona', colours: ['#A50044', '#004D98', '#EDBB00'], accent: '#D11A5C' }, // blaugrana: a brighter garnet
    86: { name: 'Real Madrid', colours: ['#FFFFFF', '#FEBE10', '#5B2C83'], accent: '#FEBE10' }, // white, gold accent
    57: { name: 'Arsenal', colours: ['#EF0107', '#FFFFFF'] },
    64: { name: 'Liverpool', colours: ['#C8102E', '#FFFFFF'] },
    65: { name: 'Manchester City', colours: ['#6CABDD', '#1C2C5B'] },
    66: { name: 'Manchester United', colours: ['#DA291C', '#FBE122'] },
    61: { name: 'Chelsea', colours: ['#034694', '#FFFFFF'] },
    5: { name: 'Bayern München', colours: ['#DC052D', '#0066B2'] },
    524: { name: 'Paris Saint-Germain', colours: ['#004170', '#DA291C'] },
    109: { name: 'Juventus', colours: ['#FFFFFF', '#111111'], accent: '#C9CDD4' }, // black and white: a silver accent
    108: { name: 'Inter', colours: ['#0068A8', '#111111'] },
    98: { name: 'AC Milan', colours: ['#FB090B', '#111111'] },
    4: { name: 'Borussia Dortmund', colours: ['#FDE100', '#111111'] },
    78: { name: 'Atlético de Madrid', colours: ['#CB3524', '#272E61'] },
}

// Our theme (index.css): the accent is checked against these.
const SURFACE = '#131622'
const BG = '#0B0D14'
const DARK_TEXT = '#11152A'
const WHITE = '#FFFFFF'
const AA = 4.5
const UI = 3 // non-text contrast (WCAG 1.4.11): a fill or border against the page
const BAND = 1.5 // the decorative band only needs to be visible

// -- colour maths ------------------------------------------------------------------------

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const toHex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`

export const luminance = (hex) => {
    const [r, g, b] = rgb(hex).map((v) => {
        const s = v / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
}

/** `amount` (0–1) of `b` mixed into `a`. */
export const mix = (a, b, amount) => {
    const [x, y] = [rgb(a), rgb(b)]
    return toHex(x.map((v, i) => v + (y[i] - v) * amount))
}

/** White or near-black, whichever reads better on `hex`. */
export const textOn = (hex) => (contrast(hex, WHITE) >= contrast(hex, DARK_TEXT) ? WHITE : DARK_TEXT)

/** Mix `hex` towards `toward` in 5% steps until `ok(colour)`: [colour, steps], or [null, Infinity]. */
const adjustSteps = (hex, toward, ok) => {
    for (let step = 0; step <= 20; step++) {
        const colour = mix(hex, toward, step * 0.05)
        if (ok(colour)) return [colour, step]
    }
    return [null, Infinity]
}
const adjust = (hex, toward, ok) => adjustSteps(hex, toward, ok)[0] ?? toward

const isWhiteish = (hex) => luminance(hex) > 0.75

// -- parsing -------------------------------------------------------------------------------

/** "Red / Navy Blue / Orange" -> ['#D71920', '#1B2A57', '#F47A20']; unknown names are skipped. */
export const parseClubColours = (text) => {
    if (typeof text !== 'string') return []
    return text
        .split(/\s*(?:\/|,|&|\band\b|-)\s*/i)
        .map((name) => COLOUR_NAMES[name.trim().toLowerCase().replace(/\s+/g, ' ')])
        .filter(Boolean)
}

// -- the theme -----------------------------------------------------------------------------

const standsOut = (c) => Math.min(contrast(c, SURFACE), contrast(c, BG)) >= UI

/**
 * The accent: the first colour that isn't white (white is only a detail) and stands out
 * against our dark background, else the first one lightened until it does. If neither white
 * nor near-black text reaches AA on it, it is nudged the shorter way: darker for white text
 * (while it still stands out) or lighter for dark text; a tie keeps white text.
 */
export const pickAccent = (colours) => {
    const candidates = colours.filter((c) => !isWhiteish(c))
    if (!candidates.length) return null
    const base = candidates.find(standsOut) ?? adjust(candidates[0], WHITE, standsOut)
    if (contrast(base, textOn(base)) >= AA) return base
    const [darker, down] = adjustSteps(base, '#000000', (c) => contrast(c, WHITE) >= AA && standsOut(c))
    const [lighter, up] = adjustSteps(base, WHITE, (c) => contrast(c, DARK_TEXT) >= AA)
    return down <= up ? darker : lighter
}

/** CSS variables for a team page, or null to keep our normal theme. Never throws. */
export const clubTheme = (team) => {
    try {
        const override = team?.id != null ? CLUB_OVERRIDES[team.id] : null
        const colours = override?.colours ?? parseClubColours(team?.club_colors)
        if (!colours.length) return null
        const accent = override?.accent ?? pickAccent(colours)
        if (!accent) return null // only white: keep our accent

        const primary = colours[0]
        const secondary = colours[1] ?? colours[0]
        const onAccent = textOn(accent)
        // Text in the accent colour on dark cards (pills, chips): lighten until AA on a 15% accent tint.
        const accentText = adjust(accent, WHITE, (c) => contrast(c, mix(SURFACE, accent, 0.15)) >= AA)
        // Hover for filled buttons: a little lighter, or darker for white text, keeping AA.
        const hover = adjust(mix(accent, onAccent === WHITE ? '#000000' : WHITE, 0.12), accent, (c) => contrast(c, onAccent) >= AA)

        // The hero band: one solid block per colour (no muddy blends); a colour too close to our
        // dark card (black, navy) is lifted just enough to show.
        const band = colours
            .map((c) => adjust(c, WHITE, (x) => contrast(x, SURFACE) >= BAND))
            .map((c, i, all) => `${c} ${+((i * 100) / all.length).toFixed(2)}% ${+(((i + 1) * 100) / all.length).toFixed(2)}%`)
            .join(', ')

        return {
            '--club-primary': primary,
            '--club-secondary': secondary,
            '--club-band': band,
            '--club-accent': accent,
            '--club-on-accent': onAccent,
            '--color-fi-accent': 'var(--club-accent)',
            '--color-fi-on-accent': 'var(--club-on-accent)',
            '--color-fi-accent-light': accentText,
            '--color-fi-accent-hover': hover,
        }
    } catch {
        return null
    }
}
