// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import LeagueTop, { Rank, Versus } from './LeagueTop'

const player = { name: 'Hana Sample', photo: null }

describe('you against the model', () => {
    const show = (duel, who = player) => {
        const { container } = render(<Versus duel={duel} player={who} />)
        const bar = [...container.querySelector('[data-testid="versus-bar"]').children].map((part) => part.style.flexGrow)
        return { container, bar, text: container.textContent }
    }

    it.each([
        ['you lead', { matches: 12, you: 14, model: 11 }, 'Points on the 12 matches you picked. You lead by 3.', ['14', '11']],
        ['the model leads', { matches: 9, you: 4, model: 8 }, 'Points on the 9 matches you picked. The model leads by 4.', ['4', '8']],
        ['level', { matches: 5, you: 6, model: 6 }, 'Points on the 5 matches you picked. Level.', ['1', '1']],
        ['one match, nothing for the model', { matches: 1, you: 3, model: 0 }, 'Points on the match you picked. You lead by 3.', ['3']],
        ['0–0 after a finished pick', { matches: 2, you: 0, model: 0 }, 'Points on the 2 matches you picked. No points for either of you yet.', ['1', '1']],
        ['no finished pick', { matches: 0, you: 0, model: 0 }, 'Your points against the model start with your first finished pick.', []],
    ])('%s', (_, duel, words, parts) => {
        const { bar, text } = show(duel)
        expect(text).toContain(`You ${duel.you}`)
        expect(text).toContain(`Model ${duel.model}`)
        expect(text).toContain(words)
        expect(bar).toEqual(parts)
    })

    it('says when it is missing, without made-up points', () => {
        const { bar, text } = show(null)
        expect(text).toContain('You –')
        expect(text).toContain('Your points against the model can’t be shown right now.')
        expect(bar).toEqual([])
    })

    it('shows your photo, or your initials', () => {
        expect(show({ matches: 0, you: 0, model: 0 }).text).toContain('HS')
        const { container } = show({ matches: 0, you: 0, model: 0 }, { name: 'Hana Sample', photo: 'https://p/hana.webp' })
        expect(container.querySelector('img').getAttribute('src')).toBe('https://p/hana.webp')
    })
})

describe('your rank', () => {
    const board = (mine, min_graded = 10) => {
        const all = Array.from({ length: 11 }, (_, i) => ({ name: `Fan ${i}`, rank: i + 1 }))
        const you = mine && { is_you: true, rank: null, points_per_pick: 1, ...mine }
        return { min_graded, ranked: you?.rank ? [...all, you] : all, unranked: you && !you.rank ? [you] : [] }
    }
    const show = (data) => render(<Rank board={data} />).container

    it('is shown once there is one', () => {
        expect(show(board({ rank: 4, graded: 14, points_per_pick: 1.5 })).textContent).toBe('Your rank4th of 121.50 points per finished pick')
    })

    it.each([
        [{ graded: 7 }, 10, '3 more finished picks and you get a rank7 of 10 finished', 7],
        [{ graded: 9 }, 10, 'One more finished pick and you get a rank9 of 10 finished', 9],
        [{ graded: 4 }, 6, '2 more finished picks and you get a rank4 of 6 finished', 4], // the server's number
        [{ graded: 0 }, 10, '10 finished picks and you get a rank0 of 10 finished', 0],
        [null, 5, '5 finished picks and you get a rank0 of 5 finished', 0],
    ])('says what is missing for one: %j', (mine, needed, words, done) => {
        const container = show(board(mine, needed))
        expect(container.textContent).toBe(words)
        const steps = [...container.querySelectorAll('[aria-hidden="true"] > span')]
        expect(steps).toHaveLength(needed)
        expect(steps.filter((s) => s.className.includes('bg-fi-accent'))).toHaveLength(done)
    })

    it('says when it is missing', () => {
        expect(show(null).textContent).toBe('Your rank can’t be shown right now.')
    })
})

it('one half failing leaves the other half', () => {
    render(<LeagueTop me={{ data: null, error: new Error('503') }} board={{ data: { min_graded: 10, ranked: [], unranked: [] } }} player={player} />)
    expect(screen.getByText('Your points against the model can’t be shown right now.')).toBeTruthy()
    expect(screen.getByText('10 finished picks and you get a rank')).toBeTruthy()
})
