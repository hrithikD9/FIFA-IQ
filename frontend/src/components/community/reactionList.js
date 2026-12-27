/** The quick reactions, by the server's names. Any other one is the emoji itself. */
export const REACTIONS = [
    { emoji: 'ball', sign: '⚽', word: 'Football' },
    { emoji: 'fire', sign: '🔥', word: 'Fire' },
    { emoji: 'clap', sign: '👏', word: 'Clap' },
    { emoji: 'laugh', sign: '😂', word: 'Laugh' },
    { emoji: 'wow', sign: '😮', word: 'Wow' },
]
const byName = new Map(REACTIONS.map((r, i) => [r.emoji, { ...r, place: i }]))

/** One of them in the emoji box, by the server's name. */
export const serverName = (sign) => REACTIONS.find((r) => r.sign === sign)?.emoji ?? sign

/** The first font has only flags, and is only there where flags would be shown as letters: see flagFont.js. */
export const EMOJI_FONT = { fontFamily: '"Twemoji Country Flags", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif' }

export const MOST_SHOWN = 10

/**
 * The reactions to show under a message, { emoji, sign, word, count, has }: `counts` is { emoji: how many }, `own` the user's. The
 * order is always the same, so that none moves when numbers change. If there are more than `most`, `more` has the least given ones.
 */
export const listed = (counts, own, most) => {
    const all = Object.entries(counts)
        .filter(([, count]) => count > 0)
        .map(([emoji, count]) => ({ sign: emoji, word: emoji, place: REACTIONS.length, ...byName.get(emoji), emoji, count, has: emoji === own }))
        .sort((a, b) => a.place - b.place || (a.emoji < b.emoji ? -1 : 1))
    if (all.length <= most) return { given: all, more: [] }
    const first = new Set(all.toSorted((a, b) => b.has - a.has || b.count - a.count).slice(0, most))
    return { given: all.filter((r) => first.has(r)), more: all.filter((r) => !first.has(r)) }
}
