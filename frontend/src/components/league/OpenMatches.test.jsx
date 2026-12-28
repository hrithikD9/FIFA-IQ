// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { formatMatchDate } from '../../utils/football'
import OpenMatches from './OpenMatches'

const at = (days, hour, minute = 0) => new Date(2026, 11, 28 + days, hour, minute).toISOString() // local time, 28 December is a Monday
const team = (id, name, tla) => ({ id, name: `${name} FC`, short_name: name, tla })
const fixture = (id, utc_date, you = null) => ({ match: { id, utc_date, home_team: team(id * 10, `Home ${id}`, `H${id}`), away_team: team(id * 10 + 1, `Away ${id}`, `A${id}`) }, you, model: null })
const FIXTURES = [
    fixture(1, at(0, 23, 30), { pick: 'home', score: { home: 2, away: 1 } }),
    fixture(2, at(1, 0, 15), { pick: 'away', score: null }),
    fixture(3, at(1, 20), { pick: 'draw', score: null }),
    fixture(4, at(3, 20)),
    fixture(5, at(3, 21)),
    fixture(6, at(4, 21)),
    fixture(7, at(7, 21)),
]
beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 11, 28, 12), toFake: ['Date'] }))
afterEach(() => vi.useRealTimers())

const show = (selected = FIXTURES[0], fixtures = FIXTURES) => {
    const onSelect = vi.fn()
    render(<OpenMatches fixtures={fixtures} selected={selected} onSelect={onSelect} />)
    return onSelect
}
const days = () => screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
const matches = () => screen.getAllByRole('listitem')

it('groups by the local day, with the kick-off and the saved pick or "Pick"', () => {
    show()
    expect(days()).toEqual(['Today', 'Tomorrow', 'Thursday'])
    expect(within(screen.getByRole('list', { name: 'Tomorrow' })).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('region', { name: 'Open matches' }).textContent).toContain('3 of 7 picked')
    const names = matches().map((li) => within(li).getByRole('button').textContent)
    expect(names[0]).toMatch(/Home 1 vs .*Away 1 \S*30\D* 2–1Your pick: Home 1 win 2–1$/)
    expect(names[1]).toMatch(/\d:?15\D* A2Your pick: Away 2 win$/)
    expect(names[2]).toMatch(/\d:00\D* DrawYour pick: Draw$/)
    expect(names[3]).toMatch(/\d:00\D* Pick$/)
})

it('shows the first 5, then all, then fewer; a week from now has its date', () => {
    show()
    expect(matches()).toHaveLength(5)
    const all = screen.getByRole('button', { name: 'Show all 7' })
    expect(all.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(all)
    expect(matches()).toHaveLength(7)
    expect(days().at(-1)).toBe(formatMatchDate(at(7, 21)))
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(matches()).toHaveLength(5)
})

it('always shows the selected match, also after the first 5', () => {
    show(FIXTURES[6])
    expect(matches()).toHaveLength(6)
    const [current] = screen.getAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'true')
    expect(current.textContent).toContain('Home 7')
})

it('has no "Show all" with 5 or fewer, or when the selected one is the only one left', () => {
    show(FIXTURES[0], FIXTURES.slice(0, 5))
    show(FIXTURES[5], FIXTURES.slice(0, 6))
    expect(screen.queryByRole('button', { name: /Show/ })).toBeNull()
})

it('tells which match was chosen, and is where the tour points', () => {
    const onSelect = show()
    const button = within(matches()[3]).getByRole('button')
    expect(button.dataset.tour).toBe('league-match')
    fireEvent.click(button)
    expect(onSelect).toHaveBeenCalledWith(4)
})
