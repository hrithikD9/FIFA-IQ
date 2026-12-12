// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PlayerSearch from './PlayerSearch'
import { fetchPlayerPhotos, searchPlayers } from '../../services/footballApi'

vi.mock('../../services/footballApi', () => ({ searchPlayers: vi.fn(), fetchPlayerPhotos: vi.fn() }))

const BARCA = { id: 81, name: 'FC Barcelona', short_name: 'Barça', crest: null }
const MADRID = { id: 86, name: 'Real Madrid CF', short_name: 'Real Madrid', crest: null }
const FRANCE = { id: 773, name: 'France', short_name: 'France', crest: null }
const KYLIAN = { id: 3, name: 'Kylian Mbappé', nationality: 'France', position_group: 'ATT', club: MADRID, national_team: FRANCE }
const ETHAN = { id: 4, name: 'Ethan Mbappé', nationality: 'France', position_group: 'MID', club: null, national_team: null }

// Results arrive after the debounce, which can run long on a busy machine.
const SLOW = { timeout: 3000 }

const Where = () => <p data-testid="path">{useLocation().pathname + useLocation().search}</p>

const renderSearch = (props = {}) =>
    render(
        <MemoryRouter initialEntries={['/players']}>
            <Routes>
                <Route path="*" element={<><PlayerSearch {...props} /><Where /></>} />
            </Routes>
        </MemoryRouter>,
    )

// Reset before each test, not after: the previous test's photo lookup can still
// run during its clean-up (a passive effect committed with the last results), and
// it must get a promise, never the undefined of a freshly reset mock.
beforeEach(() => {
    searchPlayers.mockReset().mockResolvedValue({ players: [], indexed: 0 })
    fetchPlayerPhotos.mockReset().mockResolvedValue({ photos: {}, pending: 0 })
})

describe('PlayerSearch', () => {
    it('waits for two characters, then searches once the typing settles', async () => {
        searchPlayers.mockResolvedValue({ players: [KYLIAN, ETHAN], indexed: 2 })
        fetchPlayerPhotos.mockResolvedValue({ photos: { 3: 'https://p/3.png' }, pending: 0 })
        renderSearch()
        const input = screen.getByRole('combobox', { name: 'Search players' })

        fireEvent.change(input, { target: { value: 'm' } })
        expect(screen.queryByRole('listbox')).toBeNull()

        fireEvent.change(input, { target: { value: 'mbap' } })
        const list = await screen.findByRole('listbox')
        expect(await within(list).findByText('Kylian Mbappé', {}, SLOW)).toBeTruthy()
        expect(searchPlayers).toHaveBeenCalledTimes(1)
        expect(searchPlayers.mock.calls[0][0]).toBe('mbap')
        expect(within(list).getAllByRole('option')).toHaveLength(2)
        expect(within(list).getByText('Forward')).toBeTruthy()
    })

    it('opens the chosen player with the keyboard, in their club context', async () => {
        searchPlayers.mockResolvedValue({ players: [KYLIAN, ETHAN], indexed: 2 })
        fetchPlayerPhotos.mockResolvedValue({ photos: {}, pending: 0 })
        renderSearch()
        const input = screen.getByRole('combobox', { name: 'Search players' })
        fireEvent.change(input, { target: { value: 'mbappe' } })
        await screen.findByText('Ethan Mbappé', {}, SLOW)

        fireEvent.keyDown(input, { key: 'ArrowDown' })
        expect(screen.getByRole('option', { name: /Ethan Mbappé/ }).getAttribute('aria-selected')).toBe('true')
        fireEvent.keyDown(input, { key: 'ArrowUp' })
        fireEvent.keyDown(input, { key: 'Enter' })
        expect(screen.getByTestId('path').textContent).toBe('/players/3?team=86')
        expect(input.value).toBe('')
    })

    it('hands the player (with photo) to onSelect instead of navigating', async () => {
        searchPlayers.mockResolvedValue({ players: [{ ...KYLIAN, club: BARCA }], indexed: 1 })
        fetchPlayerPhotos.mockResolvedValue({ photos: { 3: 'https://p/3.png' }, pending: 0 })
        const onSelect = vi.fn()
        renderSearch({ onSelect })
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'kylian' } })
        fireEvent.click(await screen.findByRole('option', { name: /Kylian Mbappé/ }, SLOW))
        expect(onSelect).toHaveBeenCalledTimes(1)
        expect(onSelect.mock.calls[0][0]).toMatchObject({ id: 3 })
        expect(screen.getByTestId('path').textContent).toBe('/players')
    })

    it('says when nothing matches', async () => {
        searchPlayers.mockResolvedValue({ players: [], indexed: 4000 })
        renderSearch()
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzzz' } })
        expect(await screen.findByText('No players found for “zzzz”.', {}, SLOW)).toBeTruthy()
    })
})
