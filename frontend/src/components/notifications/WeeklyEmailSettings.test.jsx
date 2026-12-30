// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import { authenticatedFetch } from '../../services/api'
import WeeklyEmailSettings from './WeeklyEmailSettings'

vi.mock('../../services/api', () => ({ authenticatedFetch: vi.fn() }))

const BARCA = { id: 81, name: 'FC Barcelona', short_name: 'Barça' }
let server
beforeEach(() => {
    server = { available: true, ask: false, frequency: 'weekly' }
    authenticatedFetch.mockReset().mockImplementation(async (_, options) => {
        if (options?.method === 'PUT') server.frequency = JSON.parse(options.body).frequency
        return { ...server }
    })
})
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})
const open = async (club = BARCA) => {
    const view = render(
        <MemoryRouter>
            <AuthContextObject.Provider value={{ user: { email: 'fan@x.io', favoriteClub: club } }}>
                <WeeklyEmailSettings />
            </AuthContextObject.Provider>
        </MemoryRouter>,
    )
    await act(async () => {})
    return view.container
}
const chosen = () => screen.getAllByRole('radio').map((r) => [r.textContent, r.getAttribute('aria-checked')])

it('says what comes, when and to which address', async () => {
    const page = await open()
    expect(screen.getByRole('region', { name: 'Barça’s week by email' }).textContent).toContain('Monday morning, to fan@x.io')
    expect(screen.getByRole('radiogroup', { name: 'How often' })).toBeTruthy()
    expect(chosen()).toEqual([['Off', 'false'], ['Weekly', 'true'], ['Monthly', 'false']])
    expect(page.textContent).toContain('Nothing comes in a week without news about your club.')
})

it('saves a change with the time zone of the browser', async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: 'Asia/Dhaka' })
    const page = await open()
    await userEvent.click(screen.getByRole('radio', { name: 'Monthly' }))
    const [path, options] = authenticatedFetch.mock.lastCall
    expect([path, options.method, JSON.parse(options.body)]).toEqual(['/email', 'PUT', { frequency: 'monthly', place: 'settings', time_zone: 'Asia/Dhaka' }])
    expect(chosen()[2]).toEqual(['Monthly', 'true'])
    expect(page.textContent).toContain('The first Monday of a month, in the morning, to fan@x.io')
})

it('goes back if it couldn’t be saved, and says so', async () => {
    await open()
    authenticatedFetch.mockRejectedValueOnce(new Error('Not now.'))
    await userEvent.click(screen.getByRole('radio', { name: 'Off' }))
    expect(screen.getByRole('alert').textContent).toBe('Not now.')
    expect(chosen()[1]).toEqual(['Weekly', 'true'])
})

it('without a favourite club: pick one first', async () => {
    server.frequency = 'off'
    const page = await open(null)
    expect(page.textContent).toBe('Your club’s week by emailPick a favourite club first.')
    expect(screen.getByRole('link', { name: 'Pick a favourite club' }).getAttribute('href')).toBe('/profile')
})

it.each([
    ['while it is switched off', async () => ({ available: false, ask: false, frequency: 'off' })],
    ['if it can’t be loaded', async () => Promise.reject(new Error('down'))],
])('nothing %s', async (_, answer) => {
    authenticatedFetch.mockImplementation(answer)
    expect((await open()).textContent).toBe('')
})
