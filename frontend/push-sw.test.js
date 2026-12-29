import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The part of the service worker for notifications (public/push-sw.js), in a made-up worker.
const code = readFileSync(new URL('./public/push-sw.js', import.meta.url), 'utf8')
const SITE = 'https://fifa-iq.example'

let on
let shown // the notifications on the device
let pages
let calls // every showNotification
let opened
let endpoint

const page = (visibilityState, answers = true) => ({
    visibilityState,
    focus: vi.fn(async () => {}),
    navigate: vi.fn(async () => {}),
    postMessage: vi.fn((data, [port]) => answers && port.postMessage('ok')),
})

beforeEach(() => {
    on = {}
    shown = []
    pages = []
    calls = []
    opened = []
    endpoint = 'https://fcm.googleapis.com/fcm/send/a'
    const registration = {
        pushManager: { getSubscription: async () => ({ endpoint }) },
        getNotifications: async ({ tag }) => shown.filter((n) => n.tag === tag),
        showNotification: async (title, options) => {
            if (options.silent && options.vibrate) throw new TypeError('Silent notifications must not specify vibration patterns.')
            calls.push({ title, ...options })
            shown = shown.filter((n) => n.tag !== options.tag)
            const note = { title, ...options, close: () => (shown = shown.filter((n) => n !== note)) }
            shown.push(note)
        },
    }
    const self = {
        location: { origin: SITE },
        registration,
        addEventListener: (name, fn) => (on[name] = fn),
        clients: { matchAll: async () => pages, openWindow: async (url) => opened.push(url) },
    }
    new Function('self', code)(self)
})

const event = (more) => {
    let done
    return { ...more, waitUntil: (promise) => (done = promise), done: () => done }
}
const push = async (message) => {
    const e = event({ data: { json: () => (message === undefined ? JSON.parse('') : message) } })
    on.push(e)
    await e.done()
}
const tap = async (note) => {
    const e = event({ notification: note })
    on.notificationclick(e)
    await e.done()
}

const GOAL = { id: 7, kind: 'goal', title: '⚽ GOAL! Barça 2–1 Real Madrid', body: 'Barça scored · La Liga', tag: 'match-501', link: '/results/501', icon: 'https://crests.example/81.png' }

describe('showing', () => {
    it('a goal looks as in the design', async () => {
        await push(GOAL)
        expect(shown).toHaveLength(1)
        expect(shown[0]).toMatchObject({
            title: '⚽ GOAL! Barça 2–1 Real Madrid',
            body: 'Barça scored · La Liga',
            icon: 'https://crests.example/81.png',
            image: '/goal-push.png',
            badge: '/push-badge.png',
            vibrate: [120, 60, 120],
        })
    })

    it('a red card has its own picture and stays beside the goal', async () => {
        await push(GOAL)
        await push({ ...GOAL, id: 8, kind: 'red_card', title: '🟥 Red card: Vini Jr. (Real Madrid)', tag: 'line-8' })
        expect(shown.map((n) => n.image)).toEqual(['/goal-push.png', '/red-push.png'])
    })

    it('has the big picture only for goals, and the site’s icon without a crest', async () => {
        await push({ ...GOAL, kind: 'result', icon: undefined })
        expect(shown[0].image).toBeUndefined()
        expect(shown[0].icon).toBe('/pwa-192x192.png')
    })

    it('a countdown has the time of the kick-off on this device’s clock', async () => {
        await push({ id: 1, kind: 'countdown', title: '15 minutes to kick-off', body: 'Barça vs Real Madrid · La Liga', tag: 'match-501', link: '/results/501', kickoff: '2026-12-28T20:00:00Z' })
        const time = new Date('2026-12-28T20:00:00Z').toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        expect(shown[0].body).toBe(`Barça vs Real Madrid · La Liga · ${time}`)
    })

    it('one line per match, and each one makes a sound', async () => {
        await push({ ...GOAL, id: 5, kind: 'match_reminder', title: 'Kick-off' })
        await push({ ...GOAL, id: 6 })
        await push({ ...GOAL, id: 7, kind: 'result', title: 'FT' })
        await push({ ...GOAL, id: 8, tag: 'match-502', title: 'Another match' })
        expect(shown.map((n) => n.title)).toEqual(['FT', 'Another match'])
        expect(calls.every((c) => c.renotify === true && !c.silent)).toBe(true)
    })

    it('an older one that comes later doesn’t take the place of the newer', async () => {
        await push({ ...GOAL, id: 9, title: '2–1' })
        await push({ ...GOAL, id: 8, title: '1–1' })
        expect(shown.map((n) => n.title)).toEqual(['2–1'])
        expect(calls.at(-1).silent).toBe(true)
    })

    it('shows something also when it can’t read it', async () => {
        await push(undefined)
        expect(shown[0].title).toBe('FIFA-IQ')
    })
})

describe('with the site open', () => {
    it('and visible: nothing, and a score that is now wrong goes', async () => {
        await push({ ...GOAL, id: 6, title: '1–1' })
        await push({ ...GOAL, id: 5, tag: 'line-5', title: 'Something else' })
        pages = [page('hidden'), page('visible')]
        await push(GOAL)
        expect(shown.map((n) => n.title)).toEqual(['Something else'])
        expect(calls).toHaveLength(2)
    })

    it('but in the background: it comes', async () => {
        pages = [page('hidden')]
        await push(GOAL)
        expect(shown).toHaveLength(1)
    })

    it('a test always comes', async () => {
        pages = [page('visible')]
        await push({ kind: 'test', title: 'Notifications work on this device', body: '', tag: 'test', link: '/notifications' })
        expect(shown).toHaveLength(1)
    })

    it('Safari gets it without a sound and it goes at once: a device that shows nothing is taken off there', async () => {
        endpoint = 'https://web.push.apple.com/abc'
        pages = [page('visible')]
        await push(GOAL)
        expect(calls).toHaveLength(1)
        expect(calls[0]).toMatchObject({ silent: true, renotify: false })
        expect(shown).toEqual([])
    })
})

describe('tapping', () => {
    const note = (data) => ({ data, close: vi.fn() })

    it('opens the page in a new window', async () => {
        const n = note(GOAL)
        await tap(n)
        expect(n.close).toHaveBeenCalled()
        expect(opened).toEqual([`${SITE}/results/501?notification=7`])
    })

    it('keeps what is in the link, and works without an id', async () => {
        await tap(note({ id: 3, link: '/results/501?comment=4#c' }))
        await tap(note({ link: '/community/12' }))
        expect(opened).toEqual([`${SITE}/results/501?comment=4&notification=3#c`, `${SITE}/community/12`])
    })

    it('uses a window that is open, the visible one first, without loading it again', async () => {
        pages = [page('hidden'), page('visible')]
        await tap(note(GOAL))
        expect(opened).toEqual([])
        expect(pages[0].focus).not.toHaveBeenCalled()
        expect(pages[1].focus).toHaveBeenCalled()
        expect(pages[1].postMessage.mock.calls[0][0]).toEqual({ type: 'fifa-iq-open', path: '/results/501?notification=7', id: 7 })
        expect(pages[1].navigate).not.toHaveBeenCalled()
    })

    it('loads the page there if that window doesn’t answer', async () => {
        pages = [page('hidden', false)]
        await tap(note(GOAL))
        expect(pages[0].navigate).toHaveBeenCalledWith(`${SITE}/results/501?notification=7`)
    })

    it('opens a new one if the browser doesn’t allow that', async () => {
        pages = [page('hidden', false)]
        pages[0].navigate.mockRejectedValue(new TypeError('no'))
        await tap(note(GOAL))
        expect(opened).toHaveLength(1)
    })

    it('never leads to another site', async () => {
        for (const link of ['https://evil.example/', '//evil.example/a', 'javascript:alert(1)']) await tap(note({ id: 1, link }))
        expect(opened).toEqual(Array(3).fill(`${SITE}/notifications?notification=1`))
    })
})
