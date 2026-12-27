// @vitest-environment node
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EMOJIS, GROUPS, emojiFor } from './emojiData'
import { REACTIONS } from './reactionList'

const server = readFileSync(new URL('../../../../backend/data/emoji.txt', import.meta.url), 'utf8').trim().split('\n')

afterEach(() => vi.unstubAllGlobals())

describe('the emoji of the box', () => {
    it('are exactly those that the server accepts, in every skin tone', () => {
        expect(EMOJIS.map((e) => [e.emoji, ...Object.values(e.skins ?? {})].join(' '))).toEqual(server)
    })

    it('have a name, words to find them and a group; no group is empty', () => {
        expect(EMOJIS.filter((e) => !e.label || !e.tags[0])).toEqual([])
        expect([...new Set(EMOJIS.map((e) => e.category))].sort()).toEqual(GROUPS.map((g) => g.index))
        expect(EMOJIS.find((e) => e.emoji === '🇨🇼')).toMatchObject({ label: 'Curaçao', tags: [expect.stringContaining('curacao')] })
    })

    it('include the quick ones, so that both ways give the same reaction', () => {
        expect(REACTIONS.filter((r) => !EMOJIS.some((e) => e.emoji === r.sign))).toEqual([])
    })

    it('leave out what the server leaves out, in every skin tone', () => {
        const { emojis } = emojiFor(['🖕', '🐒'])
        expect(emojis).toHaveLength(EMOJIS.length - 2)
        expect(emojis.some((e) => e.emoji === '🖕' || e.emoji === '🐒')).toBe(false)
    })

    // A device that knows emoji up to version 13: a newer one is an empty box in the colour of the text, or two emoji side by side.
    it('leave out what this device can’t show', () => {
        const known = new Map(EMOJIS.map((e) => [e.emoji, e.version <= 13]))
        let drawn = ''
        const context = {
            clearRect: () => {},
            measureText: (text) => ({ width: text === '😀' || known.get(text) ? 16 : 32 }),
            fillText: (text) => (drawn = text),
            getImageData: () => ({ data: known.get(drawn) ? [1, 2, 3] : [context.fillStyle] }),
        }
        vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
        expect(Math.max(...emojiFor([]).emojis.map((e) => e.version))).toBe(13)
        const { measureText } = context
        context.measureText = () => ({ width: 16 }) // only the colour tells
        expect(Math.max(...emojiFor([]).emojis.map((e) => e.version))).toBe(13)
        Object.assign(context, { measureText, getImageData: () => ({ data: [1] }) }) // only the width tells
        expect(Math.max(...emojiFor([]).emojis.map((e) => e.version))).toBe(13)
    })
})
