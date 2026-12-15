/*
 * A club page's accent theme from its colours: football-data.org's `clubColors`
 * ("Red / Navy Blue / Orange"), or a hand-tuned entry for the clubs we demo.
 *
 * clubTheme(team) returns CSS variables for the page wrapper, or null (normal theme).
 * Only the accent changes: index.css points the fi-accent tokens at a club colour that is
 * checked for contrast, so text, cards and backgrounds stay as they are. There is one set
 * per theme (dark, light), as a colour that reads on our dark cards may not on white ones.
 *   --club-primary, --club-secondary     the raw colours, for decoration only: some club colours
 *                                        are mid-tones no text colour reaches AA on
 *   --club-{dark,light}-accent           the accent (fills, borders), 3:1 against the page
 *   --club-{dark,light}-on-accent        text on it, AA 4.5:1
 *   --club-{dark,light}-accent-text      accent-coloured text on a 15% accent tint, AA
 *   --club-{dark,light}-accent-hover     a filled button's hover, AA with its text
 *   --club-{dark,light}-band             the hero band, solid blocks that show on the card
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

// Our themes (index.css): the accent is checked against their card and page colours; `away`
// is the direction that adds contrast against them.
const DARK_TEXT = '#11152A'
const WHITE = '#FFFFFF'
const BLACK = '#000000'
export const MODES = {
    dark: { surface: '#131622', bg: '#0B0D14', away: WHITE },
    light: { surface: '#FFFFFF', bg: '#F4F6FB', away: BLACK },
}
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

const standsOut = (c, mode) => Math.min(contrast(c, mode.surface), contrast(c, mode.bg)) >= UI
const readable = (c) => contrast(c, textOn(c)) >= AA

/**
 * The accent for a theme: the first colour that isn't white (white is only a detail) and
 * stands out against the page, else the first one moved away from the page colour until it
 * does. If neither white nor near-black text reaches AA on it, it is nudged the shorter way:
 * darker for white text or lighter for dark text, still standing out; a tie keeps white text.
 */
export const pickAccent = (colours, mode = MODES.dark) => {
    const candidates = colours.filter((c) => !isWhiteish(c))
    if (!candidates.length) return null
    const base = candidates.find((c) => standsOut(c, mode)) ?? adjust(candidates[0], mode.away, (c) => standsOut(c, mode))
    if (readable(base)) return base
    const [darker, down] = adjustSteps(base, BLACK, (c) => contrast(c, WHITE) >= AA && standsOut(c, mode))
    const [lighter, up] = adjustSteps(base, WHITE, (c) => contrast(c, DARK_TEXT) >= AA && standsOut(c, mode))
    if (down === Infinity && up === Infinity) return adjust(base, mode.away, (c) => readable(c) && standsOut(c, mode))
    return down <= up ? darker : lighter
}

/** The accent's variables for one theme. */
const modeVars = (name, colours, accent, mode) => {
    const onAccent = textOn(accent)
    // Accent-coloured text on cards (pills, chips): moved away from the page until AA on a 15% accent tint.
    const accentText = adjust(accent, mode.away, (c) => contrast(c, mix(mode.surface, accent, 0.15)) >= AA)
    // Hover for filled buttons: a little lighter, or darker for white text, keeping AA.
    const hover = adjust(mix(accent, onAccent === WHITE ? BLACK : WHITE, 0.12), accent, (c) => contrast(c, onAccent) >= AA)
    // The hero band: one solid block per colour (no muddy blends); a colour too close to the
    // card (black or navy on dark, white on light) is moved just enough to show.
    const band = colours
        .map((c) => adjust(c, mode.away, (x) => contrast(x, mode.surface) >= BAND))
        .map((c, i, all) => `${c} ${+((i * 100) / all.length).toFixed(2)}% ${+(((i + 1) * 100) / all.length).toFixed(2)}%`)
        .join(', ')
    return {
        [`--club-${name}-accent`]: accent,
        [`--club-${name}-on-accent`]: onAccent,
        [`--club-${name}-accent-text`]: accentText,
        [`--club-${name}-accent-hover`]: hover,
        [`--club-${name}-band`]: band,
    }
}

/** CSS variables for a team page, or null to keep our normal theme. Never throws. */
export const clubTheme = (team) => {
    try {
        const override = team?.id != null ? CLUB_OVERRIDES[team.id] : null
        const colours = override?.colours ?? parseClubColours(team?.club_colors)
        if (!colours.length) return null
        // A hand-picked accent is used where it works as it is; otherwise (Real Madrid's gold or
        // Juventus's silver on white) the club's colours are picked from as for any club.
        const fits = (c, mode) => c && standsOut(c, mode) && readable(c)
        const accents = Object.fromEntries(
            Object.entries(MODES).map(([name, mode]) => [name, fits(override?.accent, mode) ? override.accent : pickAccent(colours, mode)]),
        )
        if (!accents.dark || !accents.light) return null // only white: keep our accent

        return {
            '--club-primary': colours[0],
            '--club-secondary': colours[1] ?? colours[0],
            ...modeVars('dark', colours, accents.dark, MODES.dark),
            ...modeVars('light', colours, accents.light, MODES.light),
        }
    } catch {
        return null
    }
}
