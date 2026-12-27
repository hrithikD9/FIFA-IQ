import { CLUB_OVERRIDES, MODES, clubTheme, contrast, luminance, mix, parseClubColours } from '../../utils/clubTheme'

// Only for chat rooms: club pages and fan cards keep the club's usual colours.
const ROOM_COLOURS = {
    81: { band: ['#A50044', '#004D98'], soft: '#004D98', accent: { light: '#A50044' } }, // Barcelona: garnet on soft blue
    5: { band: ['#DC052D', '#FFFFFF'], soft: '#DC052D' }, // Bayern: red on pale red, no blue
}
const SITE = { accent: { dark: '#A9B4FF', light: '#4A56D0' }, soft: '#4A56D0' } // fi-accent, for General and clubs without colours
const MUTED = { dark: '#9AA1B5', light: '#596178' } // fi-muted (index.css), the weakest text in a room
const SOFTNESS = { dark: { page: 0.2, bubble: 0.3 }, light: { page: 0.07, bubble: 0.13 } } // how much of the colour
const AA = 4.5

/** How far a colour is from grey: 0 for black, white and grey, 255 for pure red. */
const chroma = (hex) => {
    const parts = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return Math.max(...parts) - Math.min(...parts)
}
const isGrey = (hex) => chroma(hex) < 40 // also silver and cream

/** `amount` of the colour in the card's, or less if the text on it would be hard to read. */
const soften = (colour, mode, amount) => {
    const soft = mix(MODES[mode].surface, colour, amount)
    return amount <= 0 || contrast(MUTED[mode], soft) >= AA ? soft : soften(colour, mode, Math.max(amount - 0.02, 0))
}

/** The colour, moved away from the backgrounds until it is readable on them. */
const readableOn = (colour, mode, backgrounds, step = 0) => {
    const text = mix(colour, MODES[mode].away, step)
    return step >= 1 || backgrounds.every((b) => contrast(text, b) >= AA) ? text : readableOn(colour, mode, backgrounds, step + 0.05)
}

/**
 * Props for everything that wears a club's colours in Community: the club page's accent for buttons and the user's own messages,
 * and for each theme --room-<theme>-page (behind the messages), -bubble (others' messages), -name (their names) and -band (stripes).
 * Without a club, or if its colours aren't known: the site's colours.
 */
export const roomLook = (club) => {
    const theme = club && clubTheme(club)
    const own = theme && ROOM_COLOURS[club.id]
    const colours = theme ? (CLUB_OVERRIDES[club.id]?.colours ?? parseClubColours(club.club_colors)) : null
    const band = own?.band ?? colours
    const vars = {}
    for (const mode of ['dark', 'light']) {
        if (own?.accent?.[mode]) theme[`--club-${mode}-accent`] = own.accent[mode]
        const accent = theme?.[`--club-${mode}-accent`] ?? SITE.accent[mode]
        // Dortmund's accent on white is black, which would make the room grey: then it is their first real colour, if they have one.
        const soft = own?.soft ?? (!theme ? SITE.soft : isGrey(accent) ? (colours.find((c) => !isGrey(c)) ?? accent) : accent)
        const more = mode === 'light' && luminance(soft) > 0.45 ? 2.5 : 1 // a little yellow can't be seen on white
        const page = soften(soft, mode, SOFTNESS[mode].page * more)
        const bubble = soften(soft, mode, SOFTNESS[mode].bubble * more)
        const stripes = band ?? [accent]
        const width = 100 / stripes.length
        vars[`--room-${mode}-page`] = page
        vars[`--room-${mode}-bubble`] = bubble
        vars[`--room-${mode}-name`] = readableOn(accent, mode, [page, bubble])
        vars[`--room-${mode}-band`] = `linear-gradient(90deg, ${stripes.map((c, i) => `${c} ${i * width}% ${(i + 1) * width}%`).join(', ')})`
    }
    return { style: { ...theme, ...vars }, ...(theme && { 'data-club-theme': 'on' }) }
}

/**
 * The same for a match room, which belongs to neither club: the site's colours, and --room-<theme>-header, which goes from the home club's
 * soft colour to the away club's. The stripes in both clubs' colours: Band.jsx.
 */
export const matchLook = (home, away) => {
    const { style } = roomLook(null)
    const clubs = [home, away].map((club) => roomLook(club).style)
    const headers = ['dark', 'light'].map((mode) => [`--room-${mode}-header`, `linear-gradient(90deg, ${clubs.map((c) => c[`--room-${mode}-bubble`]).join(', ')})`])
    return { style: { ...style, ...Object.fromEntries(headers) } }
}
