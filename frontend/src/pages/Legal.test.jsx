// @vitest-environment jsdom
import React from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { ToastProvider } from '../components/ToastContext'
import { AuthContextObject } from '../context/useAuth'

vi.mock('../services/publicApi', () => ({ fetchStatus: vi.fn(async () => ({ demo: false })) }))
vi.mock('../services/footballApi', async (original) => ({ ...(await original()), fetchLiveMatches: vi.fn(async () => ({ matches: [] })) }))
vi.mock('../services/profileApi', async (original) => ({ ...(await original()), fetchRole: vi.fn(async () => ({ role: 'user', can_moderate: false })) }))
vi.mock('../services/followsApi', async (original) => ({ ...(await original()), fetchFollows: vi.fn(async () => ({ follows: [] })) }))
vi.mock('../services/notificationsApi', async (original) => ({
    ...(await original()),
    fetchNotifications: vi.fn(async () => ({ notifications: [], unread: 0 })),
    fetchNotificationPrefs: vi.fn(async () => ({ prefs: {} })),
}))

const fan = { id: 'u1', email: 'fan@club.com', fullName: 'Leo Fan', isAdmin: false }
const VISITORS = {
    'signed out': { isAuthenticated: false, user: null },
    'signed in': { isAuthenticated: true, user: fan },
    'signed in, no club yet': { isAuthenticated: true, user: { ...fan, needsOnboarding: true } },
}
const open = (path, who) =>
    render(
        <AuthContextObject.Provider value={{ loading: false, signOut: vi.fn(), ...VISITORS[who] }}>
            <MemoryRouter initialEntries={[path]}>
                <ToastProvider>
                    <App />
                </ToastProvider>
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )

beforeEach(() => {
    window.scrollTo = vi.fn()
    document.title = 'FIFA-IQ'
})

const PAGES = [
    ['/privacy', 'Privacy policy', ['What we keep', 'Who can see it', 'How long we keep it', 'Deleting your account', 'Services we use', 'Cookies and tracking', 'Contact'], 3],
    ['/terms', 'Terms and Conditions', ['What FIFA-IQ is', 'Predictions are estimates', 'Your account', 'Using the site fairly', 'Comments and Community', 'What you write', 'Leaving, or being removed', 'No guarantee', 'Changes', 'Contact'], 4],
]

describe.each(Object.keys(VISITORS))('Privacy policy and Terms, %s', (who) => {
    it.each(PAGES)('%s', async (path, title, parts, points) => {
        const view = open(path, who)
        const page = await screen.findByRole('article')
        expect(within(page).getByRole('heading', { level: 1 }).textContent).toBe(title)
        expect(within(page).getByText('Last updated 28 December 2026')).toBeTruthy()
        expect(within(page).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(parts)
        expect(within(page).getAllByRole('listitem')).toHaveLength(points)
        expect(within(page).getByRole('link', { name: 'footballiq.neub@gmail.com' }).getAttribute('href')).toBe('mailto:footballiq.neub@gmail.com')
        // The same layout as Football History: the app's menu when signed in, else the footer.
        expect(Boolean(screen.queryByRole('link', { name: 'Fixtures' }))).toBe(who !== 'signed out')
        expect(Boolean(screen.queryByRole('contentinfo'))).toBe(who === 'signed out')
        expect(document.title).toBe(`${title} · FIFA-IQ`)
        view.unmount()
        expect(document.title).toBe('FIFA-IQ')
    })
})

it('the footer and the Terms link to them, and each opens at the top', async () => {
    open('/terms', 'signed out')
    await userEvent.click(within(screen.getByRole('article')).getByRole('link', { name: 'Privacy policy' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeTruthy()
    await userEvent.click(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Terms' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Terms and Conditions' })).toBeTruthy()
    expect(document.title).toBe('Terms and Conditions · FIFA-IQ')
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe('/privacy')
    expect(window.scrollTo).toHaveBeenCalledTimes(3)
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0)
})
