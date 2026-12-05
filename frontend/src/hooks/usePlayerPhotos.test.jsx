// @vitest-environment jsdom
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchPlayerPhotos } from '../services/footballApi'
import { usePlayerPhotos } from './usePlayerPhotos'

vi.mock('../services/footballApi', () => ({ fetchPlayerPhotos: vi.fn(), fetchTeamPhotos: vi.fn() }))

const Photos = ({ players }) => {
    const photos = usePlayerPhotos(players)
    return <p>{JSON.stringify(photos)}</p>
}

afterEach(() => {
    vi.useRealTimers()
    fetchPlayerPhotos.mockReset()
})

describe('usePlayerPhotos', () => {
    it('sends only usable players, trimmed to the fields the backend needs', async () => {
        fetchPlayerPhotos.mockResolvedValue({ photos: { 7: 'https://p/7.png' }, pending: 0 })
        render(
            <Photos
                players={[
                    { id: 7, name: 'Pedri', team: 'FC Barcelona', date_of_birth: '2002-11-25T00:00:00Z', position: 'Midfield' },
                    { id: null, name: 'No id' },
                    { id: 8, name: '' },
                ]}
            />,
        )
        expect(await screen.findByText('{"7":"https://p/7.png"}')).toBeTruthy()
        expect(fetchPlayerPhotos).toHaveBeenCalledTimes(1)
        expect(fetchPlayerPhotos.mock.calls[0][0]).toEqual([
            { id: 7, name: 'Pedri', team: 'FC Barcelona', nationality: null, date_of_birth: '2002-11-25' },
        ])
    })

    it('does not call the backend for an empty list', () => {
        render(<Photos players={[]} />)
        expect(fetchPlayerPhotos).not.toHaveBeenCalled()
        expect(screen.getByText('{}')).toBeTruthy()
    })

    it('asks again later while photos are pending', async () => {
        vi.useFakeTimers()
        fetchPlayerPhotos
            .mockResolvedValueOnce({ photos: {}, pending: 1 })
            .mockResolvedValueOnce({ photos: { 7: 'https://p/7.png' }, pending: 0 })
        render(<Photos players={[{ id: 7, name: 'Pedri' }]} />)
        await act(async () => {})
        expect(screen.getByText('{}')).toBeTruthy()
        await act(async () => {
            await vi.advanceTimersByTimeAsync(25_000)
        })
        expect(screen.getByText('{"7":"https://p/7.png"}')).toBeTruthy()
        expect(fetchPlayerPhotos).toHaveBeenCalledTimes(2)
    })
})
