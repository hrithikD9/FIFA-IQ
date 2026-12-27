import data from './emoji.json'

/** The emoji for the box, from emoji.json, which scripts/emoji-data.mjs makes. Only the box imports this. */
const TONES = { light: '🏻', 'medium-light': '🏼', medium: '🏽', 'medium-dark': '🏾', dark: '🏿' }
export const FLAGS = 9 // the group of the flags

export const GROUPS = Object.entries(data.groups).map(([index, label]) => ({ index: Number(index), label }))

const skins = (template) => Object.fromEntries(Object.entries(TONES).map(([tone, sign]) => [tone, template.replaceAll('*', sign)]))

export const EMOJIS = data.emojis.map(([emoji, category, label, version, words, template]) => ({
    emoji,
    category,
    label,
    version,
    tags: [words],
    ...(template && { skins: skins(template) }),
}))

const canvas = () => {
    try {
        return Object.assign(document.createElement('canvas'), { width: 24, height: 24 }).getContext('2d', { willReadFrequently: true })
    } catch {
        return null
    }
}

/**
 * The newest Emoji version that this device can show. It looks at one emoji of each: in colour it looks the same whatever the text colour,
 * unlike the empty box for an unknown one, and one made of several is as wide as one.
 */
const newestShown = () => {
    const c = canvas()
    if (!c) return Infinity
    c.font = '16px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
    c.textBaseline = 'top'
    const pixels = (emoji, colour) => {
        c.clearRect(0, 0, 24, 24)
        c.fillStyle = colour
        c.fillText(emoji, 0, 2)
        return c.getImageData(0, 0, 24, 24).data.join()
    }
    const width = c.measureText('😀').width
    const shows = (emoji) => c.measureText(emoji).width < width * 1.5 && pixels(emoji, '#f00') === pixels(emoji, '#00f')
    const samples = new Map(EMOJIS.filter((e) => e.category !== FLAGS).map((e) => [e.version, e.emoji]))
    return [...samples.keys()].sort((a, b) => b - a).find((version) => shows(samples.get(version))) ?? Infinity
}

/** What the box shows: without those that the server leaves out, and those that this device can't show. */
export const emojiFor = (leftOut) => {
    const newest = newestShown()
    const emojis = EMOJIS.filter((e) => e.version <= newest && !leftOut.includes(e.emoji))
    return { locale: 'en', emojis, categories: GROUPS, skinTones: Object.fromEntries(Object.keys(TONES).map((tone) => [tone, `${tone.replace('-', ' ')} skin tone`])) }
}
