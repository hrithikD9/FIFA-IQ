// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AppShell from './AppShell'

vi.mock('../../context/useAuth', async (importOriginal) => ({
    ...(await importOriginal()),
    useAuth: () => ({ user: { fullName: 'Test Fan', email: 'fan@example.com', isAdmin: false } }),
}))
vi.mock('../../services/footballApi', () => ({ fetchLiveMatches: vi.fn(async () => ({ matches: [] })) }))
const status = vi.hoisted(() => ({ demo: false }))
vi.mock('../../services/publicApi', () => ({ fetchStatus: vi.fn(async () => status) }))
const role = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../../services/profileApi', () => ({ fetchRole: role.fetch }))
vi.mock('../../services/followsApi', () => ({ fetchFollows: vi.fn(async () => ({ follows: [] })) }))
vi.mock('../../services/notificationsApi', () => ({
    fetchNotifications: vi.fn(async () => ({ notifications: [], unread: 0 })),
    markNotificationsRead: vi.fn(),
    deleteNotification: vi.fn(),
    fetchNotificationPrefs: vi.fn(async () => ({ prefs: {} })),
}))

// jsdom has no matchMedia: a desktop-sized window.
const setDesktop = (matches) => {
    window.matchMedia = () => ({ matches, addEventListener: () => {}, removeEventListener: () => {} })
}

const memory = {}
Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
        getItem: (k) => (k in memory ? memory[k] : null),
        setItem: (k, v) => {
            memory[k] = String(v)
        },
        removeItem: (k) => delete memory[k],
    },
})

const renderAt = (path) =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route element={<AppShell />}>
                    <Route path="/" element={<p>Home page</p>} />
                    <Route path="/fixtures" element={<p>Fixtures page</p>} />
                </Route>
            </Routes>
        </MemoryRouter>,
    )

const drawer = () => screen.getByRole('dialog', { name: 'Menu', hidden: true })
const drawerOpen = () => drawer().closest('[aria-hidden]').getAttribute('aria-hidden') === 'false'

beforeEach(() => {
    for (const k of Object.keys(memory)) delete memory[k]
    setDesktop(true)
    role.fetch.mockReset()
    role.fetch.mockResolvedValue({ role: 'user', can_moderate: false })
})

describe('AppShell sidebar', () => {
    it('homepage: no sidebar; the menu button opens it as a drawer that closes on backdrop, Escape or a link', async () => {
        renderAt('/')
        await act(async () => {})
        expect(document.getElementById('app-sidebar')).toBeNull()
        expect(drawerOpen()).toBe(false)

        const menu = screen.getByRole('button', { name: 'Open menu' })
        fireEvent.click(menu)
        expect(drawerOpen()).toBe(true)
        expect(menu.getAttribute('aria-expanded')).toBe('true')

        fireEvent.click(screen.getByTestId('sidebar-backdrop'))
        expect(drawerOpen()).toBe(false)

        fireEvent.click(menu)
        fireEvent.keyDown(document, { key: 'Escape' })
        expect(drawerOpen()).toBe(false)

        fireEvent.click(menu)
        fireEvent.click(screen.getByRole('link', { name: 'Fixtures', hidden: true }))
        expect(await screen.findByText('Fixtures page')).toBeTruthy()
        // Fixtures is an app page: the docked sidebar is back.
        expect(document.getElementById('app-sidebar')).toBeTruthy()
    })

    it('app pages: the sidebar is open by default and the menu button hides or shows it (remembered)', async () => {
        renderAt('/fixtures')
        await act(async () => {})
        expect(document.getElementById('app-sidebar')).toBeTruthy()

        fireEvent.click(screen.getByRole('button', { name: 'Hide sidebar' }))
        expect(document.getElementById('app-sidebar')).toBeNull()
        expect(memory['fi-sidebar-docked']).toBe('off')

        fireEvent.click(screen.getByRole('button', { name: 'Show sidebar' }))
        expect(document.getElementById('app-sidebar')).toBeTruthy()
        expect(memory['fi-sidebar-docked']).toBe('on')
    })

    it('small screens: the sidebar is always a drawer', async () => {
        setDesktop(false)
        renderAt('/fixtures')
        await act(async () => {})
        expect(document.getElementById('app-sidebar')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
        expect(drawerOpen()).toBe(true)
    })

    it('small screens: Tab and Shift+Tab stay inside the open drawer, and closing it returns focus to the menu button', async () => {
        setDesktop(false)
        renderAt('/fixtures')
        await act(async () => {})
        const menu = screen.getByRole('button', { name: 'Open menu' })
        fireEvent.click(menu)
        const items = [...drawer().querySelectorAll('a[href], button:not([disabled])')]
        const first = items[0]
        const last = items[items.length - 1]

        last.focus()
        fireEvent.keyDown(document, { key: 'Tab' })
        expect(document.activeElement).toBe(first)

        fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
        expect(document.activeElement).toBe(last)

        // Focus somehow outside (e.g. the page behind): Tab brings it back in.
        menu.focus()
        fireEvent.keyDown(document, { key: 'Tab' })
        expect(drawer().contains(document.activeElement)).toBe(true)

        fireEvent.keyDown(document, { key: 'Escape' })
        expect(drawerOpen()).toBe(false)
        expect(document.activeElement).toBe(menu)
    })

    it('small screens: following a link in the drawer doesn’t leave focus inside the hidden drawer', async () => {
        setDesktop(false)
        renderAt('/')
        await act(async () => {})
        const menu = screen.getByRole('button', { name: 'Open menu' })
        fireEvent.click(menu)
        const link = screen.getByRole('link', { name: 'Fixtures' })
        link.focus()
        fireEvent.click(link)
        expect(await screen.findByText('Fixtures page')).toBeTruthy()
        expect(drawerOpen()).toBe(false)
        expect(document.activeElement).toBe(menu)
    })
})

describe('AppShell Moderation link', () => {
    const link = () => screen.queryByRole('link', { name: 'Moderation', hidden: true })

    it.each([
        ['moderators and admins get it, last in the list', async () => ({ role: 'moderator', can_moderate: true }), true],
        ['others don’t', async () => ({ role: 'user', can_moderate: false }), false],
        ['nobody does while the server hasn’t answered', () => new Promise(() => {}), false],
        ['nobody does when the server can’t be asked', async () => Promise.reject(new Error('offline')), false],
    ])('%s', async (_, answer, shown) => {
        role.fetch.mockImplementation(answer)
        renderAt('/fixtures')
        await act(async () => {})
        expect(Boolean(link())).toBe(shown)
        const links = [...screen.getByRole('navigation', { name: 'Main' }).querySelectorAll('a')].map((a) => a.textContent)
        expect(links).toHaveLength(shown ? 12 : 11)
        if (shown) expect([links.at(-1), link().getAttribute('href')]).toEqual(['Moderation', '/moderation'])
        expect(role.fetch).toHaveBeenCalledTimes(1)
    })

    it('is in the drawer on small screens too', async () => {
        role.fetch.mockResolvedValue({ role: 'admin', can_moderate: true })
        setDesktop(false)
        renderAt('/fixtures')
        await act(async () => {})
        expect(drawer().contains(link())).toBe(true)
    })
})

describe('AppShell Community link', () => {
    it.each([
        ['who can see it', { role: 'user', can_moderate: false, community: true }, ['Legends', 'Community']],
        ['a moderator who can see it', { role: 'moderator', can_moderate: true, community: true }, ['Community', 'Moderation']],
        ['a moderator who can’t', { role: 'moderator', can_moderate: true, community: false }, ['Legends', 'Moderation']],
        ['everyone else', { role: 'user', can_moderate: false, community: false }, ['Football History', 'Legends']],
    ])('for %s', async (_, answer, last) => {
        role.fetch.mockResolvedValue(answer)
        renderAt('/fixtures')
        await act(async () => {})
        const links = [...screen.getByRole('navigation', { name: 'Main' }).querySelectorAll('a')]
        expect(links.slice(-2).map((a) => a.textContent)).toEqual(last)
        expect(links.some((a) => a.getAttribute('href') === '/community')).toBe(answer.community)
        expect(role.fetch).toHaveBeenCalledTimes(1)
    })
})

describe('AppShell demo badge', () => {
    it('shows "Demo data" only when the backend serves the demo snapshot', async () => {
        setDesktop(true)
        status.demo = true
        const { unmount } = renderAt('/fixtures')
        expect(await screen.findByText('Demo data')).toBeTruthy()
        unmount()
        status.demo = false
    })
})
