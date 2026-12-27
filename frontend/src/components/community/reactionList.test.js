import { describe, expect, it } from 'vitest'
import { MOST_SHOWN, listed, serverName } from './reactionList'

const signs = (list) => list.map((r) => r.sign).join('')

describe('the reactions under a message', () => {
    it('the quick ones first, then the others, always in the same order', () => {
        const { given, more } = listed({ '🎉': 9, wow: 1, '🇧🇩': 2, ball: 3, clap: 0 }, '🇧🇩', MOST_SHOWN)
        expect([signs(given), more]).toEqual(['⚽😮🇧🇩🎉', []])
        expect(signs(listed({ ball: 1, '🇧🇩': 9, '🎉': 1, wow: 30 }, null, MOST_SHOWN).given)).toBe('⚽😮🇧🇩🎉')
        expect(signs(listed({ '1️⃣': 5, clap: 1, wow: 1, laugh: 1, fire: 1 }, null, MOST_SHOWN).given)).toBe('🔥👏😂😮1️⃣')
        expect(given.map((r) => [r.word, r.count, r.has])).toEqual([['Football', 3, false], ['Wow', 1, false], ['🇧🇩', 2, true], ['🎉', 9, false]])
    })

    it('if there are too many, the most given ones and the user’s own', () => {
        const counts = Object.fromEntries(['🍎', '🍇', '🍓', '🍒', '🍋', '🍉'].map((e, i) => [e, i + 1]))
        const { given, more } = listed(counts, '🍎', 3)
        expect([given.map((r) => r.count).sort(), more.map((r) => r.count).sort()]).toEqual([[1, 5, 6], [2, 3, 4]])
        expect(given.map((r) => r.emoji)).toEqual(given.map((r) => r.emoji).toSorted())
    })

    it('the quick ones have the server’s name, also from the box', () => {
        expect(['⚽', '🔥', '👏', '😂', '😮', '🎉', '👏🏽'].map(serverName)).toEqual(['ball', 'fire', 'clap', 'laugh', 'wow', '🎉', '👏🏽'])
    })
})
