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
    ['/privacy', 'Privacy policy', ['What we keep', 'Who can see it', 'How long we keep it', 'Deleting your account', 'Services we use', 'Cookies and tracking', 'Contact'], 5],
    ['/terms', 'Terms and Conditions', ['What FIFA-IQ is', 'Predictions are estimates', 'Your account', 'Using the site fairly', 'Comments and Community', 'What you write', 'Leaving, or being removed', 'No guarantee', 'Changes', 'Contact'], 4],
]

describe.each(Object.keys(VISITORS))('Privacy policy and Terms, %s', (who) => {
    it.each(PAGES)('%s', async (path, title, parts, points) => {
        const view = open(path, who)
        const page = await screen.findByRole('article')
        expect(within(page).getByRole('heading', { level: 1 }).textContent).toBe(title)
        expect(within(page).getByText(`Last updated ${title === 'Privacy policy' ? 30 : 28} December 2026`)).toBeTruthy()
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

it('says what we keep about devices, for how long, and what the push services see', () => {
    open('/privacy', 'signed out')
    const text = screen.getByRole('article').textContent
    for (const sentence of [
        'The address and keys your browser gives us for sending them, the kind of device, when you added it and when it last worked. We also note the latest “People are talking” notifications we sent to your devices, and for which room.',
        'The matches you ask to be told about go after full time, or normally at the latest about two weeks after kick-off. A device goes when you turn its notifications off, sign out there or delete your account, when a notification can no longer reach it, or when you add more than 10. If you sign in to the same account there again after signing out, its notifications normally come back on.',
        'Their contents are encrypted, so these services can’t read them, but they can see when we send one and roughly how big it is.',
        'Your browser stores what it needs to keep you signed in and to remember settings such as dark mode. It also remembers whether notifications were on or being turned on here, and when we asked you.',
    ])
        expect(text).toContain(sentence)
})

it('says what we keep for the email about the club, who sends it, and how to stop it', () => {
    open('/privacy', 'signed out')
    const text = screen.getByRole('article').textContent
    for (const sentence of [
        'We only send it after you said yes. We keep how often you want it, when and where you said yes, when you stopped it, and the time zone of your browser',
        'with the link at the end of each one, without signing in, or in your notification settings.',
        'Brevo sends our emails: the ones about your account, such as for signing up or a new password, and the one about your club. It gets your email address and what is in the email, and it can note when an email is opened and which links in it are used.',
    ])
        expect(text).toContain(sentence)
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
