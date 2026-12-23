// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isTourSeen, keepOnScreen, markTourSeen, mergeTours, replayTours, seenTours, skipAllTours, tourBlocker, tourSteps } from './tour'
import { TOURS } from './tours'

const page = (html) => {
    document.body.innerHTML = html
    return document.body
}

const ALL_TARGETS = `
    <button data-tour="menu"></button>
    <button data-tour="notifications"></button>
    <button data-tour="account"></button>
    <aside><a data-tour="nav-league"></a><a data-tour="nav-legends"></a></aside>
    <a data-tour="predict"></a>
    <div data-tour="club"><a data-tour="club-page"></a></div>
    <div data-tour="fixtures"></div>
    <div data-tour="results"></div>`

// Node's own (unconfigured) localStorage hides jsdom's: tests use an in-memory one, as elsewhere.
const memory = () => {
    const data = {}
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)) }
}
const newBrowser = () => Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true })

// The account as Supabase keeps it: updateUser replaces each top-level key as a whole.
const account = (metadata = {}, id = `u${Math.random()}`) => {
    const stored = { id, user_metadata: metadata }
    const updateUser = vi.fn(async ({ data }) => {
        stored.user_metadata = { ...stored.user_metadata, ...data }
        return { data: {}, error: null }
    })
    return {
        supabase: { auth: { updateUser, getUser: vi.fn(async () => ({ data: { user: { ...stored } } })) } },
        user: () => ({ ...stored }),
        updateUser,
    }
}

beforeEach(newBrowser)
afterEach(() => {
    document.body.innerHTML = ''
})

describe('which tours a user has seen', () => {
    it('is kept per page and per user', async () => {
        const a = account()
        await markTourSeen(a.supabase, a.user(), 'live')
        expect(isTourSeen(a.user(), 'live')).toBe(true)
        expect(isTourSeen(a.user(), 'fixtures')).toBe(false)
        expect(isTourSeen(account().user(), 'live')).toBe(false)
        expect(a.updateUser).toHaveBeenCalledWith({ data: { onboarding_tours: { round: 0, live: true } } })
    })

    it('counts the old dashboard flag, on the account or in the browser, for the dashboard only', () => {
        const a = account({ onboarding_tour_done: true })
        expect(isTourSeen(a.user(), 'dashboard')).toBe(true)
        expect(isTourSeen(a.user(), 'live')).toBe(false)
        const b = account()
        window.localStorage.setItem(`fi-tour-done:${b.user().id}`, '1')
        expect(isTourSeen(b.user(), 'dashboard')).toBe(true)
        expect(isTourSeen(b.user(), 'live')).toBe(false)
    })

    it('ignores values that are not flags', () => {
        const seen = (tours) => seenTours(account({ onboarding_tours: tours }).user())
        expect(seen('yes')).toEqual({ round: 0 })
        expect(seen(null)).toEqual({ round: 0 })
        expect(seen({ round: 'x', live: 'yes', team: 1, league: true })).toEqual({ round: 0, league: true })
        expect(isTourSeen(account({ onboarding_tour_done: 'yes' }).user(), 'dashboard')).toBe(false)
    })

    it('survives a browser whose storage is damaged', () => {
        const a = account({ onboarding_tours: { round: 0, live: true } })
        window.localStorage.setItem(`fi-tours:${a.user().id}`, '{broken')
        expect(isTourSeen(a.user(), 'live')).toBe(true)
    })

    it('merges flags of the same round, and lets a newer round win', () => {
        expect(mergeTours({ round: 1, live: true }, { round: 1, team: true })).toEqual({ round: 1, live: true, team: true })
        expect(mergeTours({ round: 2 }, { round: 1, live: true })).toEqual({ round: 2 })
        expect(mergeTours({ round: 0, all: true }, { round: 1, live: true })).toEqual({ round: 1, live: true })
    })

    it('keeps what another device saved since this page loaded', async () => {
        const a = account()
        const stale = a.user() // loaded before the other device saved
        await a.supabase.auth.updateUser({ data: { onboarding_tours: { round: 0, team: true } } })
        await markTourSeen(a.supabase, stale, 'live')
        expect(a.user().user_metadata.onboarding_tours).toEqual({ round: 0, team: true, live: true })
    })

    it('does not save again what the account already has', async () => {
        const a = account({ onboarding_tours: { round: 0, live: true } })
        await markTourSeen(a.supabase, a.user(), 'live')
        expect(a.updateUser).not.toHaveBeenCalled()
    })

    it('remembers it in this browser when saving fails', async () => {
        const a = account()
        a.updateUser.mockRejectedValue(new Error('offline'))
        await markTourSeen(a.supabase, a.user(), 'live')
        expect(isTourSeen(a.user(), 'live')).toBe(true)
    })

    it('Skip all tours marks every page', async () => {
        const a = account()
        await skipAllTours(a.supabase, a.user())
        Object.keys(TOURS).forEach((id) => expect(isTourSeen(a.user(), id)).toBe(true))
        newBrowser() // and on another device
        expect(isTourSeen(a.user(), 'legend')).toBe(true)
    })
})

describe('Replay tours', () => {
    it('makes every tour unseen again, even with the old dashboard flag', async () => {
        const a = account({ onboarding_tour_done: true, onboarding_tours: { round: 0, all: true } })
        window.localStorage.setItem(`fi-tour-done:${a.user().id}`, '1')
        await replayTours(a.supabase, a.user())
        Object.keys(TOURS).forEach((id) => expect(isTourSeen(a.user(), id)).toBe(false))
    })

    it('works at once, before the account answers', () => {
        const a = account({ onboarding_tours: { round: 0, dashboard: true } })
        const before = a.user()
        replayTours(a.supabase, before)
        expect(isTourSeen(before, 'dashboard')).toBe(false)
    })

    it('reaches another device that remembers the older round', async () => {
        const a = account()
        const deviceA = window.localStorage
        await markTourSeen(a.supabase, a.user(), 'live')
        newBrowser()
        await replayTours(a.supabase, a.user()) // on device B
        Object.defineProperty(window, 'localStorage', { value: deviceA, configurable: true })
        expect(isTourSeen(a.user(), 'live')).toBe(false)
        await markTourSeen(a.supabase, a.user(), 'team') // A's old flags don't come back
        expect(a.user().user_metadata.onboarding_tours).toEqual({ round: 1, team: true })
    })
})

describe('tourSteps', () => {
    const titles = (steps) => steps.map((s) => s.popover.title)

    it('uses every desktop step when every target is on the page, with the menu step left out', () => {
        const steps = tourSteps('dashboard', page(ALL_TARGETS))
        expect(titles(steps)).toEqual(TOURS.dashboard.filter((s) => s.id !== 'menu').map((s) => s.title))
        expect(steps[0].element).toBeUndefined() // the welcome step is centred
        expect(steps[1].element.dataset.tour).toBe('fixtures')
        expect(steps.at(-1).popover.description).toContain('You can replay them all from your profile.')
    })

    it('skips steps whose target is missing, without leaving an empty step', () => {
        const steps = tourSteps('dashboard', page('<button data-tour="notifications"></button>'))
        expect(titles(steps)).toEqual(['Welcome to FIFA-IQ', 'Notifications', 'You’re all set'])
        steps.forEach((s) => expect(s.popover.title && s.popover.description).toBeTruthy())
    })

    it('points at the menu button instead of the sidebar links on small screens', () => {
        // The closed drawer keeps its links in the page, but inert and aria-hidden.
        const steps = tourSteps(
            'dashboard',
            page(`<button data-tour="menu"></button>
                <div inert aria-hidden="true"><a data-tour="nav-league"></a><a data-tour="nav-legends"></a></div>`),
        )
        expect(titles(steps)).toEqual(['Welcome to FIFA-IQ', 'The menu', 'You’re all set'])
        expect(steps[1].element.dataset.tour).toBe('menu')
    })

    it('explains Ask the match after full time only on a match that has not kicked off', () => {
        expect(titles(tourSteps('scorecard', page('<div data-tour="match-kickoff"></div>')))).toEqual(['Before kick-off', 'After full time'])
        expect(titles(tourSteps('scorecard', page('<div data-tour="match-score"></div><div data-tour="ask"></div>')))).toEqual(['The scorecard', 'Ask the match'])
    })

    it('has nothing to show when none of a page’s targets are there', () => {
        Object.keys(TOURS)
            .filter((id) => id !== 'dashboard')
            .forEach((id) => expect(tourSteps(id, page('<main></main>'))).toEqual([]))
    })
})

describe('tourBlocker', () => {
    const blocked = (html) => tourBlocker(page(html)) !== null

    it('finds an open dialog, menu, search list or error, but not a closed (aria-hidden) drawer', () => {
        expect(blocked('<div role="dialog" aria-hidden="true" inert></div>')).toBe(false)
        expect(blocked('<div role="dialog"></div>')).toBe(true)
        expect(blocked('<div role="menu"></div>')).toBe(true)
        expect(blocked('<ul role="listbox"></ul>')).toBe(true)
        expect(blocked('<div role="alert">Access denied</div>')).toBe(true)
        expect(blocked('<div role="status">Saved</div>')).toBe(false)
    })

    it('finds a loading placeholder, except one that loads only when scrolled to', () => {
        expect(blocked('<div data-loading aria-hidden="true"></div>')).toBe(true)
        expect(blocked('<div data-lazy><div data-loading aria-hidden="true"></div></div>')).toBe(false)
    })

    it('finds a toast that times out, but not one that stays open', () => {
        expect(blocked('<div data-toast="timed"></div>')).toBe(true)
        expect(blocked('<div data-toast="open"></div>')).toBe(false)
    })

    it('finds a field being typed in, but not a focused button or checkbox', () => {
        const focused = (html) => {
            page(html).firstElementChild.focus()
            return tourBlocker() !== null
        }
        expect(focused('<input type="search">')).toBe(true)
        expect(focused('<textarea></textarea>')).toBe(true)
        expect(focused('<button>x</button>')).toBe(false)
        expect(focused('<input type="checkbox">')).toBe(false)
    })
})

describe('keepOnScreen', () => {
    // A 360 x 740 screen, and a popover at the given box (as driver.js placed it).
    const placed = (left, top, width = 336, height = 180) => {
        const el = document.createElement('div')
        el.getBoundingClientRect = vi.fn(() => ({ left: left + shiftOf(el)[0], top: top + shiftOf(el)[1], right: left + width + shiftOf(el)[0], bottom: top + height + shiftOf(el)[1], width, height }))
        return el
    }
    const shiftOf = (el) => (el.style.translate ? el.style.translate.split(' ').map(parseFloat) : [0, 0])

    beforeEach(() => {
        Object.defineProperty(document.documentElement, 'clientWidth', { value: 360, configurable: true })
        Object.defineProperty(document.documentElement, 'clientHeight', { value: 740, configurable: true })
    })

    it('moves a popover flush with the right edge 8px in', () => {
        const el = placed(24, 60) // right edge at 360
        keepOnScreen(el)
        expect(el.style.translate).toBe('-8px 0px')
        const box = el.getBoundingClientRect()
        expect(box.left).toBeGreaterThanOrEqual(8)
        expect(360 - box.right).toBe(8)
    })

    it('moves one off the left or top edge 8px in', () => {
        const el = placed(0, 2)
        keepOnScreen(el)
        expect(el.style.translate).toBe('8px 6px')
    })

    it('leaves a popover that already has room alone, and resets an old nudge', () => {
        const el = placed(12, 287)
        el.style.translate = '-8px 0px' // from the previous step
        keepOnScreen(el)
        expect(el.style.translate).toBe('')
    })
})
