// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TOUR_STEPS, blockingElement, isTourDone, rememberTourDone, tourSteps } from './tour'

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

beforeEach(() => Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true }))
afterEach(() => {
    document.body.innerHTML = ''
})

describe('isTourDone', () => {
    it('is true when the account metadata says so', () => {
        expect(isTourDone({ id: 'u1', user_metadata: { onboarding_tour_done: true } })).toBe(true)
    })

    it('is true when this browser remembers it for that user', () => {
        rememberTourDone('u1')
        expect(isTourDone({ id: 'u1', user_metadata: {} })).toBe(true)
        expect(isTourDone({ id: 'u2', user_metadata: {} })).toBe(false) // per user
    })

    it('is false when neither says so, and with no user', () => {
        expect(isTourDone({ id: 'u1', user_metadata: {} })).toBe(false)
        expect(isTourDone({ id: 'u1', user_metadata: { onboarding_tour_done: 'yes' } })).toBe(false)
        expect(isTourDone(null)).toBe(false)
    })
})

describe('tourSteps', () => {
    const titles = (steps) => steps.map((s) => s.popover.title)

    it('uses every desktop step when every target is on the page, with the menu step left out', () => {
        const steps = tourSteps(page(ALL_TARGETS))
        expect(titles(steps)).toEqual(TOUR_STEPS.filter((s) => s.id !== 'menu').map((s) => s.title))
        expect(steps[0].element).toBeUndefined() // the welcome step is centred
        expect(steps[1].element.dataset.tour).toBe('fixtures')
        expect(steps.at(-1).popover.description).toBe('You can replay this tour from your profile.')
    })

    it('skips steps whose target is missing, without leaving an empty step', () => {
        const steps = tourSteps(page('<button data-tour="notifications"></button>'))
        expect(titles(steps)).toEqual(['Welcome to FIFA-IQ', 'Notifications', 'You’re all set'])
        steps.forEach((s) => expect(s.popover.title && s.popover.description).toBeTruthy())
    })

    it('points at the menu button instead of the sidebar links on small screens', () => {
        // The closed drawer keeps its links in the page, but inert and aria-hidden.
        const steps = tourSteps(
            page(`<button data-tour="menu"></button>
                <div inert aria-hidden="true"><a data-tour="nav-league"></a><a data-tour="nav-legends"></a></div>`),
        )
        expect(titles(steps)).toEqual(['Welcome to FIFA-IQ', 'The menu', 'You’re all set'])
        expect(steps[1].element.dataset.tour).toBe('menu')
    })
})

describe('blockingElement', () => {
    it('finds an open dialog, menu or error, but not a closed (aria-hidden) drawer', () => {
        expect(blockingElement(page('<div role="dialog" aria-hidden="true" inert></div>'))).toBeNull()
        expect(blockingElement(page('<div role="dialog"></div>'))).not.toBeNull()
        expect(blockingElement(page('<div role="menu"></div>'))).not.toBeNull()
        expect(blockingElement(page('<div role="alert">Access denied</div>'))).not.toBeNull()
        expect(blockingElement(page('<div role="status">Saved</div>'))).toBeNull()
    })
})
