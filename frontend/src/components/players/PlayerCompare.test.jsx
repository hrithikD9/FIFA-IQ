// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PlayerCompare from './PlayerCompare'
import { fetchPlayer, fetchPlayerPhotos, searchPlayers } from '../../services/footballApi'

vi.mock('../../services/footballApi', () => ({ fetchPlayer: vi.fn(), searchPlayers: vi.fn(), fetchPlayerPhotos: vi.fn() }))

const BARCA = { id: 81, name: 'FC Barcelona', short_name: 'Barça', crest: null }
const MADRID = { id: 86, name: 'Real Madrid CF', short_name: 'Real Madrid', crest: null }
const LIGA = { code: 'PD', name: 'Primera Division' }
const UCL = { code: 'CL', name: 'UEFA Champions League' }
const BARCA_RECORD = { competition: LIGA, played: 15, won: 11, drawn: 2, lost: 2, goals_for: 40, goals_against: 15, clean_sheets: 6 }
const MADRID_RECORD = { competition: LIGA, played: 15, won: 10, drawn: 3, lost: 2, goals_for: 32, goals_against: 12, clean_sheets: 7 }

const person = (id, name, position_group, team) => ({ id, name, position_group, nationality: 'Spain', current_team: team })
const PLAYERS = {
    1: {
        player: person(1, 'Robert Lewandowski', 'ATT', BARCA),
        season_stats: [
            { competition: LIGA, played: 12, goals: 9, assists: 1, penalties: 2 },
            { competition: UCL, played: 4, goals: 3, assists: 0, penalties: 0 },
        ],
        club_record: BARCA_RECORD,
    },
    2: {
        player: person(2, 'Raphinha', 'ATT', BARCA),
        season_stats: [{ competition: LIGA, played: 10, goals: 5, assists: 6, penalties: 0 }],
        club_record: BARCA_RECORD,
    },
    3: {
        player: person(3, 'Pedri', 'MID', BARCA),
        season_stats: [{ competition: LIGA, played: 14, goals: 2, assists: 7, penalties: 0 }],
        club_record: BARCA_RECORD,
    },
    4: { player: person(4, 'Joan García', 'GK', BARCA), season_stats: [], club_record: BARCA_RECORD },
    5: { player: person(5, 'Thibaut Courtois', 'GK', MADRID), season_stats: [], club_record: MADRID_RECORD },
}

const SUGGESTIONS = [
    { id: 1, name: 'Robert Lewandowski', teamId: 81 },
    { id: 2, name: 'Raphinha', teamId: 81 },
    { id: 3, name: 'Pedri', teamId: 81, followed: true },
    { id: 4, name: 'Joan García', teamId: 81 },
    { id: 5, name: 'Thibaut Courtois', teamId: 86 },
]

const renderCompare = (suggestions = SUGGESTIONS) =>
    render(
        <MemoryRouter>
            <PlayerCompare suggestions={suggestions} />
        </MemoryRouter>,
    )

/** { label: 'a | b' } for every stat row shown. */
const rows = () =>
    Object.fromEntries(
        screen.getAllByTestId('stat-row').map((r) => {
            const [a, mid, b] = r.firstChild.children
            return [mid.firstChild.textContent.replace(/^Club/, ''), `${a.textContent} | ${b.textContent}`]
        }),
    )

beforeEach(() => {
    fetchPlayer.mockImplementation((id) => Promise.resolve(PLAYERS[id]))
    fetchPlayerPhotos.mockResolvedValue({ photos: {}, pending: 0 })
})

afterEach(() => {
    vi.clearAllMocks()
})

describe('PlayerCompare', () => {
    it('compares two forwards on scoring, club competitions combined', async () => {
        renderCompare()
        await screen.findByLabelText('Robert Lewandowski compared with Raphinha')
        expect(screen.getByText('Forward comparison.')).toBeTruthy()
        expect(rows()).toEqual({
            Goals: '12 | 5',
            'Non-penalty goals': '10 | 5',
            'Goals per match': '0.75 | 0.50',
            Assists: '1 | 6',
            'Goal involvements': '13 | 11',
            'Share of club’s league goals': '25% | 28%',
            Appearances: '16 | 10',
        })
        expect(screen.getByText(/Goals and assists from Primera Division · UEFA Champions League\. Club record: Primera Division, 15 matches\./)).toBeTruthy()
        expect(fetchPlayer).toHaveBeenCalledWith(1, expect.anything(), 81)
    })

    it('compares a forward and a midfielder on goal involvement', async () => {
        renderCompare([SUGGESTIONS[0], SUGGESTIONS[2]])
        await screen.findByLabelText('Robert Lewandowski compared with Pedri')
        expect(screen.getByText('Attacking contribution.')).toBeTruthy()
        const shown = rows()
        expect(Object.keys(shown)[0]).toBe('Goal involvements')
        expect(shown).not.toHaveProperty('Goals per match')
        expect(shown['Involvements per match']).toBe('0.81 | 0.64')
        expect(screen.getByText('Forward')).toBeTruthy()
        expect(screen.getByText('Midfielder')).toBeTruthy()
    })

    it('compares goalkeepers on their clubs’ defensive records (fewer conceded wins)', async () => {
        renderCompare([SUGGESTIONS[3], SUGGESTIONS[4]])
        await screen.findByLabelText('Joan García compared with Thibaut Courtois')
        expect(screen.getByText('Goalkeeper comparison.')).toBeTruthy()
        expect(rows()).toEqual({
            'Clean sheets': '6 | 7',
            'Clean-sheet rate': '40% | 47%',
            'Conceded per match': '1.00 | 0.80',
            'Goals conceded': '15 | 12',
            'League matches': '15 | 15',
        })
        const conceded = screen.getAllByTestId('stat-row')[3]
        expect(within(conceded).getByText('Lower is better')).toBeTruthy()
        const [a, , b] = conceded.firstChild.children
        expect(b.className).toContain('text-fi-strong') // Courtois conceded fewer
        expect(a.className).not.toContain('text-fi-strong')
    })

    it('swaps the two sides', async () => {
        renderCompare()
        await screen.findByLabelText('Robert Lewandowski compared with Raphinha')
        fireEvent.click(screen.getByRole('button', { name: 'Swap players' }))
        await screen.findByLabelText('Raphinha compared with Robert Lewandowski')
        expect(rows().Goals).toBe('5 | 12')
    })

    it('changes a player from the quick picks', async () => {
        renderCompare()
        await screen.findByLabelText('Robert Lewandowski compared with Raphinha')
        fireEvent.click(screen.getByRole('button', { name: 'Change player 2' }))
        expect(screen.getByRole('combobox', { name: 'Search players' })).toBeTruthy()
        const pick = screen.getByRole('button', { name: /Pedri/ })
        expect(within(pick).getByText('Following')).toBeTruthy()
        fireEvent.click(pick)
        await screen.findByLabelText('Robert Lewandowski compared with Pedri')
    })

    it('picking the other side’s player swaps them instead of comparing a player with himself', async () => {
        searchPlayers.mockResolvedValue({ players: [{ id: 2, name: 'Raphinha', club: BARCA, position_group: 'ATT' }], indexed: 1 })
        renderCompare()
        await screen.findByLabelText('Robert Lewandowski compared with Raphinha')
        fireEvent.click(screen.getByRole('button', { name: 'Change player 1' }))
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'raph' } })
        fireEvent.click(await screen.findByRole('option', { name: /Raphinha/ }, { timeout: 3000 }))
        await screen.findByLabelText('Raphinha compared with Robert Lewandowski')
    })
})
