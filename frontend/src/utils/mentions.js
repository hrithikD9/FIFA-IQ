import { fold } from './flags'

// Mentions in a message that is being written. The text box has plain text, "Hi @Ana"; `mentions` says which parts of it were chosen from
// the list, as { start, end, name, key }, in any order. Only those are mentions: names aren't unique. What is sent has MARK in each one's
// place and the people's keys (see fetchPeople) in the order of the text.
const MARK = '\uFFFC'
export const MOST_MENTIONS = 3

/** The mentions after an edit: moved with the text, and without those that were changed. `caret`: where it is now, the end of the edit. */
export const afterEdit = (mentions, before, after, caret) => {
    let tail = after.length - caret // the unchanged end
    if (tail > before.length || !before.endsWith(after.slice(caret))) tail = 0
    const most = Math.min(before.length, after.length) - tail
    let head = 0 // the unchanged start
    while (head < most && before[head] === after[head]) head++
    const moved = after.length - before.length
    return mentions
        .filter((m) => m.end <= head || m.start >= before.length - tail)
        .map((m) => (m.end <= head ? m : { ...m, start: m.start + moved, end: m.end + moved }))
}

/** What someone is looking for right before the caret, as { start, query }: "@", or "@" and the start of a name. Else null. */
export const lookingFor = (text, caret, mentions) => {
    const found = /(?:^|[\s("'“‘])@([^@\n]{0,40})$/.exec(text.slice(0, caret))
    if (!found) return null
    const start = caret - found[1].length - 1
    return mentions.some((m) => m.start === start) ? null : { start, query: found[1] }
}

/** Those of the people whose name has the query in it: first those where a word begins with it. */
export const matching = (people, query) => {
    const wanted = fold(query)
    const found = people.map((p) => ({ p, name: fold(p.name) })).filter(({ name }) => name.includes(wanted))
    const begins = ({ name }) => ` ${name}`.includes(` ${wanted}`)
    return [...found.filter(begins), ...found.filter((f) => !begins(f))].map(({ p }) => p)
}

/** With the person instead of what they were looking for (`start` to `caret`): { text, mentions, caret }. */
export const withMention = ({ text, mentions }, start, caret, { name, key }) => {
    const added = `@${name}`
    const rest = text.slice(caret)
    const next = `${text.slice(0, start)}${added}${rest.startsWith(' ') ? '' : ' '}${rest}`
    const end = start + added.length
    return { text: next, mentions: [...afterEdit(mentions, text, next, next.length - rest.length), { start, end, name, key }], caret: end + 1 }
}

/** What is sent: { body, keys }. */
export const toSend = ({ text, mentions }) => {
    const plain = (from, to) => text.slice(from, to).replaceAll(MARK, '')
    let body = ''
    let at = 0
    const sorted = [...mentions].sort((a, b) => a.start - b.start)
    for (const { start, end } of sorted) {
        body += plain(at, start) + MARK
        at = end
    }
    return { body: (body + plain(at)).trim(), keys: sorted.map((m) => m.key) }
}

/** A message's text in parts: { text }, or { text, n } for the n-th mention. `mentions`: { n, start, end }, as the server says. */
export const partsOf = (body, mentions = []) => {
    const parts = []
    let at = 0
    for (const { n, start, end } of mentions) {
        parts.push({ text: body.slice(at, start) }, { text: body.slice(start, end), n })
        at = end
    }
    return [...parts, { text: body.slice(at) }].filter((p) => p.text)
}
