// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { roundDates } from './labels'
import LastRound from './LastRound'

const team = (name, tla) => ({ id: 1, name: `${name} FC`, short_name: name, tla, crest: `https://crests/${tla}.png` })
const row = (id, more) => ({ external_match_id: id, home_team: 'Barcelona FC', away_team: 'Sevilla FC', home: team('Barcelona', 'BAR'), away: team('Sevilla', 'SEV'), result: { home: 2, away: 1 }, you: null, model: null, ...more })
const pick = (points, score = { home: 2, away: 1 }, side = 'home') => ({ pick: side, score, points })
const MATCHES = [
    row(1, { you: pick(3), model: pick(1, { home: 1, away: 0 }) }),
    row(2, { you: pick(0, null, 'away'), model: pick(3) }),
    row(3, { model: pick(3) }),
    row(4, { result: null, you: pick(null), model: null }),
]
const show = (matches) => render(<LastRound round={{ start: '2026-12-21', end: '2026-12-27', matches }} player={{ name: 'Hana Sample' }} />).container
const items = () => screen.getAllByRole('listitem').map((li) => li.textContent)

it('starts on your picks, with the points of both on those matches', () => {
    const container = show(MATCHES)
    expect(screen.getByRole('list', { name: 'Your picks' })).toBeTruthy()
    expect(container.textContent).toContain('You 3, model 4 on these matches')
    const [first, second, pending] = items()
    expect(items()).toHaveLength(3)
    expect(first).toMatch(/Barcelona2–1.*Sevilla.*Your pick: 2–1\+33 points.*The model’s pick: 1–0\+11 point$/)
    expect(second).toMatch(/Your pick: SEV winSevilla win00 points/)
    expect(pending).toContain('Pending')
    expect(pending).not.toContain('points')
    expect(pending).toMatch(/The model’s pick: No pick$/)
    expect(container.querySelector('img[src="https://crests/BAR.png"]')).toBeTruthy()
})

it('shows all matches on request, without the total of your picks', () => {
    const container = show(MATCHES)
    fireEvent.click(screen.getByRole('radio', { name: 'All matches' }))
    expect(items()).toHaveLength(4)
    expect(items()[2]).toContain('Your pick: No pick')
    expect(container.textContent).not.toContain('on these matches')
})

it('starts on all matches if you picked none', () => {
    show(MATCHES.slice(2, 3))
    expect(screen.getByRole('list', { name: 'All matches' })).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Your picks' }))
    expect(screen.getByText('You didn’t pick a match in this round.')).toBeTruthy()
})

it('a team without saved data has its name and its letters', () => {
    const container = show([row(1, { home_team: 'VfL Sampletown', home: null })])
    expect(container.querySelectorAll('img')).toHaveLength(1)
    expect(items()[0]).toContain('VfL Sampletown')
})

it('says when no round has finished yet', () => {
    show([])
    expect(screen.getByText('No finished round yet')).toBeTruthy()
})

describe('the dates of a round', () => {
    it.each([
        ['2026-12-21', '2026-12-27', '21 to 27 December'],
        ['2026-12-28', '2027-01-03', '28 December to 3 January'],
        ['2026-11-30', '2026-12-06', '30 November to 6 December'],
    ])('%s to %s', (start, end, words) => expect(roundDates(start, end)).toBe(words))
})
