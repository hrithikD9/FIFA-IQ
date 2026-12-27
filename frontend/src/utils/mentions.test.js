import { describe, expect, it } from 'vitest'
import { afterEdit, lookingFor, matching, partsOf, toSend, withMention } from './mentions'

const at = (text, name, key, from = 0) => {
    const start = text.indexOf(`@${name}`, from)
    return { start, end: start + name.length + 1, name, key }
}
const TEXT = 'Hi @Ana and @Ben!'
const BOTH = [at(TEXT, 'Ana', 'a'), at(TEXT, 'Ben', 'b')]
/** Each mention that is left, as [its text, its key]. */
const edit = (before, mentions, after, caret) => afterEdit(mentions, before, after, caret).map((m) => [after.slice(m.start, m.end), m.key])
const A = ['@Ana', 'a']
const B = ['@Ben', 'b']

describe('mentions while the text changes', () => {
    it.each([
        ['typing at the end', 'Hi @Ana and @Ben!?', 18, [A, B]],
        ['typing before them', 'Oh Hi @Ana and @Ben!', 3, [A, B]],
        ['typing between them', 'Hi @Ana, X and @Ben!', 10, [A, B]],
        ['typing right after a name', 'Hi @Ana? and @Ben!', 8, [A, B]],
        ['a letter taken from a name', 'Hi @An and @Ben!', 6, [B]],
        ['a letter put into a name', 'Hi @Anna and @Ben!', 7, [B]],
        ['the first name taken out', 'Hi  and @Ben!', 3, [B]],
        ['everything replaced', '@Ana', 4, []],
        ['everything deleted', '', 0, []],
        ['one word pasted over both', 'Hi you!', 6, []],
        ['a wrong caret', 'Hi @Ana and @Ben!?', 0, [A, B]],
    ])('%s', (_, after, caret, left) => {
        expect(edit(TEXT, BOTH, after, caret)).toEqual(left)
    })

    it('of two same names next to each other, the one that was taken out goes', () => {
        const text = '@Ben @Ben '
        const twins = [at(text, 'Ben', 'first'), at(text, 'Ben', 'second', 1)]
        expect(edit(text, twins, '@Ben ', 0)).toEqual([['@Ben', 'second']])
        expect(edit(text, twins, '@Ben ', 5)).toEqual([['@Ben', 'first']])
    })
})

describe('what someone looks for', () => {
    it.each([
        ['@', { start: 0, query: '' }],
        ['Hi @an', { start: 3, query: 'an' }],
        ['Hi (@ana d', { start: 4, query: 'ana d' }],
        ['দেখো @হৃ', { start: 5, query: 'হৃ' }],
        ['\n@a', { start: 1, query: 'a' }],
        ['me@home', null],
        ['@a\nb', null],
        [`@${'x'.repeat(41)}`, null],
        ['Hi', null],
    ])('%j', (text, found) => {
        expect(lookingFor(text, text.length, [])).toEqual(found)
    })

    it('only up to the caret, and not in a name that was chosen', () => {
        expect(lookingFor('@ana b', 3, [])).toEqual({ start: 0, query: 'an' })
        expect(lookingFor('@Ana ', 5, [at('@Ana ', 'Ana', 'a')])).toBeNull()
    })

    it('the names where a word begins with it come first', () => {
        const people = ['Joana', 'Díana Ross', 'Ann', 'হৃত্বিক'].map((name) => ({ name }))
        const names = (query) => matching(people, query).map((p) => p.name)
        expect([names('an'), names('RO'), names('dia'), names('হৃ'), names('')]).toEqual([['Ann', 'Joana', 'Díana Ross'], ['Díana Ross'], ['Díana Ross'], ['হৃত্বিক'], people.map((p) => p.name)])
    })
})

it('choosing someone puts the name in, with one space after it', () => {
    expect(withMention({ text: 'Hi @an!', mentions: [] }, 3, 6, { name: 'Ana', key: 'a' })).toEqual({ text: 'Hi @Ana !', mentions: [{ start: 3, end: 7, name: 'Ana', key: 'a' }], caret: 8 })
    const both = withMention({ text: '@ @Ben', mentions: [at('@ @Ben', 'Ben', 'b')] }, 0, 1, { name: 'Ana', key: 'a' })
    expect([both.text, both.caret, toSend(both)]).toEqual(['@Ana @Ben', 5, { body: '\uFFFC \uFFFC', keys: ['a', 'b'] }])
})

it('what is sent has no such characters of the user’s own', () => {
    expect(toSend({ text: ' a\uFFFCb @Ana\uFFFC ', mentions: [at(' a\uFFFCb @Ana\uFFFC ', 'Ana', 'a')] })).toEqual({ body: 'ab \uFFFC', keys: ['a'] })
})

it('a message in parts', () => {
    expect(partsOf('👋 @Ben!', [{ n: 1, start: 3, end: 7 }])).toEqual([{ text: '👋 ' }, { text: '@Ben', n: 1 }, { text: '!' }])
    expect(partsOf('@Ben@Ana', [{ n: 1, start: 0, end: 4 }, { n: 2, start: 4, end: 8 }])).toEqual([{ text: '@Ben', n: 1 }, { text: '@Ana', n: 2 }])
    expect(partsOf('Hi', undefined)).toEqual([{ text: 'Hi' }])
})
