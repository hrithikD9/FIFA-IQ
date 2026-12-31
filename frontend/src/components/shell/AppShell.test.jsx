// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchInvitation } from '../../services/communityApi'
import { KEY, noPushBrowser, pushBrowser } from '../../test/pushBrowser'
import { ToastProvider } from '../ToastContext'
import AppShell from './AppShell'

const person = vi.hoisted(() => ({ id: 'fan' }))
vi.mock('../../context/useAuth', async (importOriginal) => ({
    ...(await importOriginal()),
    useAuth: () => ({ user: { id: person.id, fullName: 'Test Fan', email: 'fan@example.com', isAdmin: false, needsOnboarding: person.isNew } }),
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
    fetchDevices: vi.fn(async () => ({ key: KEY, on: true, ask: true, devices: [] })),
    fetchMyMatches: vi.fn(async () => ({ matches: [], limit: 20 })),
}))

vi.mock('../../services/communityApi', () => ({ fetchInvitation: vi.fn(async () => ({ invitation: null, hello: null })), answerInvitation: vi.fn(async () => ({})) }))
vi.mock('../../utils/clearSpot', () => ({ isClearSpot: () => true }))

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
            <ToastProvider>
                <Routes>
                    <Route element={<AppShell />}>
                        <Route path="/" element={<p>Home page</p>} />
                        <Route path="/fixtures" element={<p>Fixtures page</p>} />
                        <Route path="/privacy" element={<p>Privacy page</p>} />
                        <Route path="/community/:roomId?" element={<p>Community page</p>} />
                    </Route>
                </Routes>
            </ToastProvider>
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

    it('credits where the data comes from', async () => {
        renderAt('/fixtures')
        expect((await screen.findAllByRole('link', { name: 'API-Football' }))[0].getAttribute('href')).toBe('https://www.api-football.com')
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

describe('AppShell and Community', () => {
    const button = () => screen.queryByLabelText('Open Community')
    const endSpace = () => screen.getByRole('main').className.match(/pb-\[calc\(([\d.]+)rem/)[1]
    const channel = vi.fn()
    let people = 0
    beforeEach(() => {
        fetchInvitation.mockClear()
        person.id = `fan-${(people += 1)}` // someone new: asked once per person and page load
        channel.mockClear()
        vi.stubGlobal('BroadcastChannel', class {
            constructor(name) { channel(name) }
            close() {}
        })
    })
    afterEach(() => vi.unstubAllGlobals())

    it('people who can’t see it: no button, no request, and the page as it was', async () => {
        renderAt('/fixtures')
        await act(async () => {})
        expect([button(), fetchInvitation.mock.calls.length, endSpace()]).toEqual([null, 0, '1.5'])
        expect(channel).not.toHaveBeenCalled()
    })

    it.each([
        ['/fixtures', true, '5.5'],
        ['/community', false, '1.5'],
        ['/community/2', false, '1.5'],
    ])('people who can: the button on %s: %s', async (path, there, space) => {
        role.fetch.mockResolvedValue({ role: 'user', can_moderate: false, community: true })
        renderAt(path)
        await act(async () => {})
        expect([Boolean(button()), endSpace()]).toEqual([there, space])
        expect(fetchInvitation).toHaveBeenCalledTimes(1)
        expect(channel).toHaveBeenCalledTimes(1)
    })

    it.each([
        ['/fixtures', 'max-w-[1180px]'],
        ['/community/2', undefined],
    ])('%s: the widest it gets is %s', async (path, widest) => {
        setDesktop(true)
        renderAt(path)
        await act(async () => {})
        expect(screen.getByRole('main').querySelector('.mx-auto').className.match(/max-w-\S+/)?.[0]).toBe(widest)
    })
})

describe('AppShell and the box about notifications', () => {
    const box = () => screen.queryByRole('dialog', { name: 'Never miss a goal' })
    const wait = async (seconds) => {
        for (let i = 0; i < seconds * 10; i++) await act(() => vi.advanceTimersByTimeAsync(100))
    }
    const storage = window.localStorage
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
        pushBrowser()
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
        window.HTMLDialogElement.prototype.showModal = function showModal() {
            this.open = true
        }
        window.HTMLDialogElement.prototype.close = vi.fn()
        person.id = `new-${Math.random()}`
        fetchInvitation.mockReset()
        fetchInvitation.mockResolvedValue({ invitation: null, hello: null })
    })
    afterEach(() => {
        cleanup()
        vi.useRealTimers()
        noPushBrowser()
        Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
        delete document.visibilityState
        delete window.HTMLDialogElement.prototype.showModal
        delete window.HTMLDialogElement.prototype.close
        person.isNew = false
    })

    it('comes on any page', async () => {
        renderAt('/fixtures')
        await wait(5)
        expect(box()).toBeTruthy()
        expect(box().textContent).not.toContain('mentions you')
    })

    it('someone opens the bell after a second: it comes 3 quiet seconds after they have closed it', async () => {
        renderAt('/fixtures')
        await wait(1)
        fireEvent.click(screen.getByRole('button', { name: 'Notifications' }))
        await wait(20)
        expect(box()).toBeNull()
        fireEvent.keyDown(document, { key: 'Escape' })
        await wait(2.4)
        expect(box()).toBeNull()
        await wait(1.2)
        expect(box()).toBeTruthy()
    })

    it.each([
        ['on a phone', '/community', 'Fixtures', 'Fixtures page'],
        ['from the homepage, where the frame of the page is built again', '/', 'Fixtures', 'Fixtures page'],
    ])('someone goes to another page through the drawer, %s: it comes there', async (_, from, link, page) => {
        setDesktop(false)
        renderAt(from)
        await wait(1)
        fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
        await wait(20)
        expect(box()).toBeNull()
        fireEvent.click(within(drawer()).getByRole('link', { name: link }))
        await wait(4)
        expect(screen.getByText(page)).toBeTruthy()
        expect(box()).toBeTruthy()
    })

    it('someone opens the account menu: the same', async () => {
        renderAt('/fixtures')
        await wait(1)
        fireEvent.click(document.querySelector('header [aria-haspopup="menu"]'))
        await wait(20)
        expect(box()).toBeNull()
        fireEvent.keyDown(document, { key: 'Escape' })
        await wait(4)
        expect(box()).toBeTruthy()
    })

    it('waits until the server has said whether there is an invitation, and stays away if there is one', async () => {
        role.fetch.mockResolvedValue({ role: 'user', can_moderate: false, community: true })
        let answer
        fetchInvitation.mockReturnValue(new Promise((resolve) => (answer = resolve)))
        renderAt('/fixtures')
        await wait(10)
        expect(box()).toBeNull()
        await act(async () => answer({ invitation: { club: { id: 81, name: 'FC Barcelona', short_name: 'Barça' }, leave: [] }, hello: null }))
        await wait(2)
        fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
        await wait(10)
        expect(box()).toBeNull()
    })

    it.each([
        ['there is none', async () => ({ invitation: null, hello: null })],
        ['it can’t say', async () => Promise.reject(new Error('away'))],
    ])('for people who can see Community, when %s', async (_, invitation) => {
        role.fetch.mockResolvedValue({ role: 'user', can_moderate: false, community: true })
        fetchInvitation.mockImplementation(invitation)
        renderAt('/fixtures')
        await wait(5)
        expect(box().textContent).toContain('When someone mentions you')
    })

    it('not before a club and a national team are chosen', async () => {
        person.isNew = true
        renderAt('/privacy')
        await wait(10)
        expect(screen.getByText('Privacy page')).toBeTruthy()
        expect(box()).toBeNull()
    })
})

describe('AppShell news', () => {
    it('has the entry only while News is switched on', async () => {
        renderAt('/fixtures')
        await act(async () => {})
        expect(screen.queryByRole('link', { name: 'News' })).toBeNull()
        cleanup()
        status.news = true
        renderAt('/fixtures')
        expect((await screen.findByRole('link', { name: 'News' })).getAttribute('href')).toBe('/news')
        delete status.news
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
