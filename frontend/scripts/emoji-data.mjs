// Makes the two lists of emoji that must match: src/components/community/emoji.json for the emoji box, and
// backend/data/emoji.txt, which the server checks every reaction against. A test compares them. Only needed for newer emoji:
//   npm pack emojibase-data && tar xf emojibase-data-*.tgz
//   node scripts/emoji-data.mjs package/en/data.json
// Data: emojibase-data 18.0.0 by Miles Johnson, MIT.
import { readFileSync, writeFileSync } from 'node:fs'

const NEWEST = 16 // the newest Emoji version to offer: many phones and computers don't have later ones yet, and show a box
const COMPONENTS = 2 // skin tones and hair on their own
const NO_FLAG = '1F1E8-1F1F6' // Sark: the font of flags for Windows doesn't have it (TwemojiCountryFlags.woff2)
const GROUPS = { 0: 'Smileys', 1: 'People', 3: 'Animals and nature', 4: 'Food and drink', 5: 'Travel and places', 6: 'Activities', 7: 'Objects', 8: 'Symbols', 9: 'Flags' }
const TONES = ['🏻', '🏼', '🏽', '🏾', '🏿']

const all = JSON.parse(readFileSync(process.argv[2], 'utf8')).filter((e) => e.group !== undefined && e.group !== COMPONENTS && e.version <= NEWEST && e.hexcode !== NO_FLAG)
/** With "*" where the skin tone goes, or nothing. Couples with two different tones are left out. */
const toned = (e) => {
    const skins = e.skins?.filter((s) => typeof s.tone === 'number') ?? []
    if (!skins.length) return ''
    const template = skins[0].emoji.replaceAll(TONES[0], '*')
    if (skins.length !== 5 || skins.some((s) => s.emoji !== template.replaceAll('*', TONES[s.tone - 1]))) throw new Error(`Unexpected skin tones: ${e.label}`)
    return template
}
const capital = (text) => text[0].toUpperCase() + text.slice(1)

// [emoji, group, name, version, words to find it by, with "*" for the skin tone]
const emojis = all.map((e) => {
    const name = capital(e.label.replace(/^flag: /, ''))
    const typed = name.normalize('NFD').replace(/\p{M}/gu, '') // "Curacao" finds Curaçao
    return [e.emoji, e.group, name, e.version, [...(e.tags ?? []), ...(typed === name ? [] : [typed.toLowerCase()])].join(' '), toned(e)]
})
const rows = emojis.map((e) => JSON.stringify(e)).join(',\n')
writeFileSync(new URL('../src/components/community/emoji.json', import.meta.url), `{"groups":${JSON.stringify(GROUPS)},\n"emojis":[\n${rows}\n]}\n`)

const lines = emojis.map(([emoji, , , , , t]) => [emoji, ...(t ? TONES.map((tone) => t.replaceAll('*', tone)) : [])].join(' '))
writeFileSync(new URL('../../backend/data/emoji.txt', import.meta.url), `${lines.join('\n')}\n`)
console.log(`${emojis.length} emoji, ${lines.join(' ').split(' ').length} with skin tones`)
