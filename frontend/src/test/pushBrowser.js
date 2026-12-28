import { vi } from 'vitest'

/** A made-up browser with notifications, for the tests: `browser.permission`, `.answer` (to the question), `.refuses`, and its `subscription`. */
export const pushBrowser = ({ agent = 'Mozilla/5.0 (Linux; Android 14) Chrome/143.0 Mobile Safari/537.36', permission = 'default' } = {}) => {
    const data = {}
    let made = 0
    const browser = { data, permission, answer: 'granted', refuses: null, subscription: null, unsubscribed: 0, listeners: new Set() }
    const pushManager = {
        getSubscription: async () => browser.subscription,
        subscribe: vi.fn(async ({ applicationServerKey }) => {
            if (browser.refuses) throw browser.refuses
            return browser.subscribeNow(applicationServerKey)
        }),
    }
    browser.pushManager = pushManager
    browser.subscribeNow = (key, endpoint = `https://fcm.googleapis.com/fcm/send/${++made}`) => {
        browser.subscription = {
            endpoint,
            options: { applicationServerKey: key.buffer ?? key },
            toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
            unsubscribe: vi.fn(async () => {
                browser.subscription = null
                browser.unsubscribed += 1
            }),
        }
        return browser.subscription
    }
    Object.defineProperty(window, 'localStorage', {
        value: { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)), removeItem: (k) => delete data[k] },
        configurable: true,
    })
    const registration = { pushManager }
    Object.defineProperty(navigator, 'serviceWorker', {
        value: {
            ready: Promise.resolve(registration),
            getRegistration: async () => registration,
            addEventListener: (_, fn) => browser.listeners.add(fn),
            removeEventListener: (_, fn) => browser.listeners.delete(fn),
        },
        configurable: true,
    })
    Object.defineProperty(navigator, 'userAgent', { value: agent, configurable: true })
    window.PushManager = class {}
    window.Notification = {
        get permission() {
            return browser.permission
        },
        requestPermission: vi.fn(async () => (browser.permission = browser.answer)),
    }
    return browser
}

export const noPushBrowser = () => {
    delete window.PushManager
    delete window.Notification
    delete navigator.serviceWorker
    delete navigator.userAgent
    delete navigator.brave
}

/** The key of a server, as it sends it. */
export const KEY = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'
export const keyBytes = (key = KEY) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
