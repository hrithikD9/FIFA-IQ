// @vitest-environment jsdom
import React from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FollowsProvider } from '../../context/FollowsContext'
import { fetchFollows, followEntity, unfollowEntity } from '../../services/followsApi'
import FollowButton from './FollowButton'
import FollowingCard from './FollowingCard'

vi.mock('../../services/followsApi', () => ({
    fetchFollows: vi.fn(),
    followEntity: vi.fn(),
    unfollowEntity: vi.fn(),
}))

const ARG = { entity_type: 'national_team', entity_id: 762, name: 'Argentina', crest: null, meta: { favourite: true } }
const SAKA = { entity_type: 'player', entity_id: 7, name: 'Bukayo Saka', crest: null, meta: { team_id: 57 } }

const renderWith = (ui) =>
    render(
        <MemoryRouter>
            <FollowsProvider>{ui}</FollowsProvider>
        </MemoryRouter>,
    )

beforeEach(() => {
    vi.clearAllMocks()
    fetchFollows.mockResolvedValue({ follows: [ARG, SAKA] })
})

describe('FollowButton', () => {
    it('is hidden outside the app shell', () => {
        render(<FollowButton type="club" id={81} name="FC Barcelona" />)
        expect(screen.queryByRole('button')).toBeNull()
    })

    it('shows the saved state and follows straight away', async () => {
        let resolve
        followEntity.mockReturnValue(new Promise((r) => (resolve = r)))
        renderWith(
            <>
                <FollowButton type="national_team" id={762} name="Argentina" />
                <FollowButton type="club" id={81} name="FC Barcelona" crest="https://c/81.png" meta={{ league: 'Primera Division' }} />
            </>,
        )
        const arg = await screen.findByRole('button', { name: 'Unfollow Argentina' })
        expect(arg.getAttribute('aria-pressed')).toBe('true')

        await userEvent.click(screen.getByRole('button', { name: 'Follow FC Barcelona' }))
        // Optimistic: already "following" while the request is in flight.
        expect(screen.getByRole('button', { name: 'Unfollow FC Barcelona' })).toBeTruthy()
        expect(followEntity).toHaveBeenCalledWith({
            entity_type: 'club',
            entity_id: 81,
            name: 'FC Barcelona',
            crest: 'https://c/81.png',
            meta: { league: 'Primera Division' },
        })
        resolve({ ...ARG, entity_type: 'club', entity_id: 81, name: 'FC Barcelona' })
        await waitFor(() => expect(screen.getByRole('button', { name: 'Unfollow FC Barcelona' }).disabled).toBe(false))
    })

    it('rolls back and explains when the request fails', async () => {
        unfollowEntity.mockRejectedValue(new Error('Following isn’t available right now.'))
        renderWith(<FollowButton type="national_team" id={762} name="Argentina" />)
        await userEvent.click(await screen.findByRole('button', { name: 'Unfollow Argentina' }))
        expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Following isn’t available right now.')
        expect(screen.getByRole('button', { name: 'Unfollow Argentina' })).toBeTruthy()
    })
})

describe('FollowingCard', () => {
    it('groups what the user follows and can unfollow', async () => {
        unfollowEntity.mockResolvedValue(null)
        renderWith(<FollowingCard />)
        const nations = await screen.findByRole('region', { name: 'National teams' })
        expect(within(nations).getByText('Argentina')).toBeTruthy()
        expect(within(screen.getByRole('region', { name: 'Players' })).getByRole('link', { name: /saka/i }).getAttribute('href')).toBe(
            '/players/7?team=57',
        )
        expect(screen.queryByRole('region', { name: 'Clubs' })).toBeNull()

        await userEvent.click(screen.getByRole('button', { name: 'Unfollow Bukayo Saka' }))
        expect(unfollowEntity).toHaveBeenCalledWith('player', 7)
        expect(screen.queryByText('Bukayo Saka')).toBeNull()
    })

    it('offers a retry when following is not set up yet', async () => {
        fetchFollows.mockRejectedValueOnce(new Error('503'))
        renderWith(<FollowingCard />)
        await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
        expect(await screen.findByText('Argentina')).toBeTruthy()
    })
})
