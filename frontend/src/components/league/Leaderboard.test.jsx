// @vitest-environment jsdom
import React from 'react'
import { render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import Leaderboard from './Leaderboard'

vi.mock('../fans/FanCard', () => ({ default: () => null })) // tested in components/fans/FanCard.test.jsx
afterEach(() => vi.restoreAllMocks())

const entry = (name, ppp, extra = {}) => ({ name, points_per_pick: ppp, points: 10, rank: 1, round_points: 0, exact: 0, correct: 0, graded: 10, picks: 10, is_you: false, is_model: false, ...extra })
const cells = (row) => within(row).getAllByRole('cell').map((c) => c.textContent.trim())

it('is one table: the ranked players, then those still without a rank with their progress', () => {
    render(
        <Leaderboard
            ranked={[entry('Ana', 1.2, { is_you: true, avatar_url: 'https://p/ana.webp' }), entry('FIFA-IQ model', 0.9, { is_model: true, rank: 2, points: 40, picks: 44 })]}
            unranked={[entry('Ben', 1.5, { rank: null, graded: 2, picks: 3, points: 3 }), entry('Cem', null, { rank: null, graded: 0, picks: 1, points: 0 })]}
            minGraded={8}
        />,
    )
    const table = screen.getByRole('table', { name: 'Leaderboard' })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(6)
    expect(cells(rows[1])).toEqual(['1', 'You Ana', '1.20', '10', '0', '10'])
    expect(cells(rows[2])).toEqual(['2', expect.stringMatching(/^IQFIFA-IQ model Picks every match$/), '0.90', '40', '0', '44'])
    expect(within(rows[3]).getByRole('rowheader').textContent).toBe('Not ranked yet: 8 finished picks needed')
    expect(cells(rows[4])).toEqual(['–', expect.stringMatching(/Ben 2 of 8$/), '1.50', '3', '0', '3'])
    expect(cells(rows[5])[2]).toBe('–')
    expect(rows[4].querySelector('[style]').style.width).toBe('25%')
    expect(screen.getByTestId('row-you').querySelector('img').getAttribute('src')).toBe('https://p/ana.webp')
    expect(screen.getByTestId('row-model').querySelector('img')).toBeNull()
})

it('on phones: rank, player, per pick and points, with the photos; every column has its name', () => {
    render(<Leaderboard ranked={[entry('Ana', 1.2, { avatar_url: 'https://p/ana.webp' })]} />)
    const [head, row] = screen.getAllByRole('row')
    const names = ['Rank', 'Player', 'Points per pick', 'Points', 'This round', 'Picks']
    names.forEach((name) => expect(within(head).getByRole('columnheader', { name })).toBeTruthy())
    for (const line of [head, row]) expect([...line.children].map((c) => c.className.includes('hidden sm:table-cell'))).toEqual([false, false, false, false, true, true])
    expect(row.querySelector('img').closest('.hidden')).toBeNull()
})

it('several "Anonymous fan" rows: no fan card, no name given away, and no repeated React keys', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const anonymous = (more) => entry('Anonymous fan', 1, { public_id: null, ...more })
    render(<Leaderboard ranked={[anonymous(), anonymous({ rank: 2 }), anonymous({ rank: 3, is_you: true })]} unranked={[anonymous({ rank: null, graded: 1 }), anonymous({ rank: null, graded: 1 })]} />)
    expect(screen.getAllByText('Anonymous fan')).toHaveLength(5)
    expect(screen.getByTestId('row-you').textContent).toContain('You Anonymous fan')
    expect(screen.queryByRole('button')).toBeNull()
    expect(errors).not.toHaveBeenCalled()
})

it('invites the first pick when empty', () => {
    render(<Leaderboard ranked={[]} unranked={[]} />)
    expect(screen.getByText('No picks yet')).toBeTruthy()
})
