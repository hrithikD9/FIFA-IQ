import { addDevice, turnAllDevicesOff, turnDeviceOff } from '../services/notificationsApi'
import { isIos, isStandalone } from './installPrompt'

/*
 * This browser's part of notifications while the site is closed (Web Push): its subscription at the push service of its maker. The server
 * has the list of devices; what is kept here is only which one of them this is. See context/PushDeviceContext.jsx.
 */

const MINE = 'fi-push' // { user, id, endpoint }
const ASKED = 'fi-push-asked'
const ASK_AGAIN_MS = 30 * 24 * 3_600_000
const READY_MS = 10_000
const SIGN_OUT_MS = 3_000 // signing out waits no longer than this for the server

const read = (key) => {
    try {
        return JSON.parse(window.localStorage.getItem(key))
    } catch {
        return null
    }
}

const write = (key, value) => {
    try {
        if (value == null) window.localStorage.removeItem(key)
        else window.localStorage.setItem(key, JSON.stringify(value))
    } catch {
        // storage blocked: the next visit finds out again
    }
}

export const thisDevice = () => read(MINE)

const inTime = (promise, ms) =>
    new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('took too long')), ms)
        promise.then(resolve, reject).finally(() => clearTimeout(timer))
    })

/** 'ok', or why it can't work here: 'install' (iPhone or iPad, not on the home screen), 'unsupported' or 'blocked'. */
export const pushSupport = () => {
    if (isIos() && !isStandalone()) return 'install'
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported'
    return window.Notification.permission === 'denied' ? 'blocked' : 'ok'
}

export const isBrave = () => Boolean(navigator.brave)

const BROWSERS = [
    [/Edg(e|A|iOS)?\//, 'Edge'],
    [/OPR\//, 'Opera'],
    [/SamsungBrowser\//, 'Samsung Internet'],
    [/(Firefox|FxiOS)\//, 'Firefox'],
    [/(Chrome|CriOS)\//, 'Chrome'],
    [/Safari\/|iPhone|iPad|Macintosh/, 'Safari'], // a page on the home screen of an iPhone doesn't say "Safari"
]
const SYSTEMS = [
    [/iPhone|iPod/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/CrOS/, 'ChromeOS'],
    [/Windows/, 'Windows'],
    [/Macintosh/, 'Mac'],
    [/Linux/, 'Linux'],
]

/** "Chrome on Android", from the words that the server knows. */
export const deviceName = () => {
    const agent = navigator.userAgent
    const named = (list) => list.find(([pattern]) => pattern.test(agent))?.[1]
    const system = isIos() && /Macintosh/.test(agent) ? 'iPad' : named(SYSTEMS)
    return `${isBrave() ? 'Brave' : named(BROWSERS)} on ${system}`
}

/** A phone, not a tablet or a computer: browsers on an Android tablet leave out "Mobile". */
export const isPhone = () => /iPhone|iPod|Android.*Mobile/.test(navigator.userAgent)

const bytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

const madeWith = (subscription, key) => {
    const old = subscription.options?.applicationServerKey
    return !old || String(new Uint8Array(old)) === String(bytes(key))
}

/** The browser's subscription, or null. Never waits for a service worker that isn't there. */
export const currentSubscription = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null
    const registration = await navigator.serviceWorker.getRegistration()
    return (await registration?.pushManager.getSubscription()) ?? null
}

const subscribe = async (key) => {
    const { pushManager } = await inTime(navigator.serviceWorker.ready, READY_MS)
    const old = await pushManager.getSubscription()
    if (old && madeWith(old, key)) return old
    await old?.unsubscribe()
    return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) })
}

/** Turns this device on for this person. Throws { refused: true } if the browser doesn't want to, else the server's error. */
export const turnOn = async (user, key) => {
    let subscription
    try {
        subscription = await subscribe(key)
    } catch (error) {
        throw Object.assign(new Error('The browser refused', { cause: error }), { refused: true })
    }
    try {
        const { id } = await addDevice(subscription, deviceName())
        write(MINE, { user, id, endpoint: subscription.endpoint })
        return id
    } catch (error) {
        await subscription.unsubscribe().catch(() => {})
        throw error
    }
}

/** Only here, in the browser: its address stops working, so the server drops it with the next notification at the latest. */
export const dropSubscription = async () => {
    write(MINE, null)
    try {
        await (await currentSubscription())?.unsubscribe()
    } catch {
        // nothing arrives without the server's row either
    }
}

export const turnOff = async () => {
    const subscription = await currentSubscription()
    if (subscription) await turnDeviceOff(subscription.endpoint)
    await dropSubscription()
}

/** Before signing out: nothing for this person may arrive here any more. Never fails, and never takes long. */
export const forgetDevice = async (everywhere) => {
    try {
        const subscription = await currentSubscription()
        if (everywhere) await inTime(turnAllDevicesOff(), 3 * SIGN_OUT_MS) // the others can't do it themselves
        else if (subscription) await inTime(turnDeviceOff(subscription.endpoint), SIGN_OUT_MS)
    } catch {
        // see dropSubscription
    }
    await dropSubscription()
}

/**
 * When the site opens. Brings what the server knows up to date, and returns whether this device is on for this person. `devices` and `key`:
 * the server's answer.
 *   someone else has signed in here     it is theirs now
 *   the browser has a new address       it replaces the old one, also after a change of our keys
 *   removed from the list elsewhere     off here too
 */
export const sync = async (user, { key, devices }) => {
    const mine = thisDevice()
    const subscription = await currentSubscription()
    if (!subscription && mine?.user !== user) return null
    if (!key) return null // the server can't send at the moment; when it can, everything is as before
    if (window.Notification.permission !== 'granted') {
        await turnOff()
        return null
    }
    const same = mine?.user === user && subscription && mine.endpoint === subscription.endpoint
    if (same && madeWith(subscription, key)) {
        if (devices.some((d) => d.id === mine.id)) return mine.id
        await dropSubscription()
        return null
    }
    return turnOn(user, key)
}

/** The question after "Notify me": once, and not again on this device for 30 days. */
export const mayAsk = (now = Date.now()) => !(now - read(ASKED) < ASK_AGAIN_MS)
export const asked = (now = Date.now()) => write(ASKED, now)
