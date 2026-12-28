import { addDevice, turnAllDevicesOff, turnDeviceOff } from '../services/notificationsApi'
import { isIos, isStandalone } from './installPrompt'

/*
 * This browser's part of notifications while the site is closed (Web Push): its subscription at the push service of its maker. The server
 * has the list of devices; what is kept here is only which one of them this is. See context/PushDeviceContext.jsx.
 */

const MINE = 'fi-push' // { user, id, endpoint }, or only { user } while they are turning it on: if the page closes, the next visit finishes it
const ASKED = 'fi-push-asked'
const ASK_AGAIN_MS = 30 * 24 * 3_600_000
const BOX_AGAIN_MS = 7 * 24 * 3_600_000 // AskBox.jsx comes once more after this, and not sooner than this after the other question
const BOX_TIMES = 2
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

/** This person was turning it on here, and it hasn't come to an end. */
export const isUnfinished = (user) => {
    const mine = thisDevice()
    return Boolean(mine) && mine.user === user && !mine.endpoint
}

/*
 * What this browser remembers about one person: { times, at } how often and when the box has asked, `small` when the question after
 * "Notify me" has, `never` they turned this device off by hand, `on` it was on when they signed out here.
 */
const aboutKey = (user) => `fi-push-ask:${user}`
const about = (user) => read(aboutKey(user)) ?? {}
const note = (user, change) => write(aboutKey(user), { ...about(user), ...change })

/** It was on here when this person signed out, so it is turned on again when they are back. */
export const wasOn = (user) => about(user).on === true

/** They turned it off by hand: the box never asks them here again. */
export const neverAsk = (user) => note(user, { never: true })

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

let drops = 0 // how often it was turned off since the page loaded
let running = null // { user, done }: being turned on right now, whatever happens to the page's frame meanwhile
const listeners = new Set()

const setRunning = (now) => {
    running = now
    listeners.forEach((fn) => fn())
}

/** A promise of the device's id while it is being turned on for this person, else null. */
export const turningOn = (user) => (running && running.user === user ? running.done : null)

/** Runs `fn` when it starts or ends. Returns the unsubscribe function. */
export const onTurningOn = (fn) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
}

const connect = async (user, key, dropped) => {
    let subscription
    try {
        subscription = await subscribe(key)
        if (dropped()) throw new Error('Too late')
        const { id } = await addDevice(subscription, deviceName())
        if (dropped()) throw new Error('Too late')
        write(MINE, { user, id, endpoint: subscription.endpoint })
        note(user, { on: false })
        return id
    } catch (error) {
        const late = dropped()
        // The browser has only one subscription: by now it can be that of whoever came next.
        if (subscription && !(late && (running || thisDevice()))) await subscription.unsubscribe().catch(() => {})
        if (late) throw Object.assign(new Error('It was turned off again meanwhile', { cause: error }), { dropped: true })
        throw subscription ? error : Object.assign(new Error('The browser refused', { cause: error }), { refused: true })
    }
}

/** Can take half a minute. By then it may be someone else's turn. */
const start = (user, key) => {
    if (turningOn(user)) return running.done
    const before = drops
    const now = { user, done: connect(user, key, () => drops !== before) }
    const end = () => void (running === now && setRunning(null))
    setRunning(now)
    now.done.then(end, end)
    return now.done
}

/**
 * Turns this device on for this person, who has said yes. Throws { refused: true } if the browser doesn't want to, { dropped: true } if it was
 * turned off or they signed out meanwhile, else the server's error. Without any answer the next visit tries again.
 */
export const turnOn = async (user, key) => {
    write(MINE, { user })
    try {
        return await start(user, key)
    } catch (error) {
        if (error.refused || error.status) write(MINE, null)
        throw error
    }
}

/** Only here, in the browser: its address stops working, so the server drops it with the next notification at the latest. */
export const dropSubscription = async () => {
    drops += 1
    setRunning(null)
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
export const forgetDevice = async (user, everywhere) => {
    const mine = thisDevice()?.user === user
    const unfinished = isUnfinished(user)
    let on = mine
    try {
        const subscription = await currentSubscription()
        on &&= Boolean(subscription)
        if (everywhere) await inTime(turnAllDevicesOff(), 3 * SIGN_OUT_MS) // the others can't do it themselves
        else if (subscription) {
            const answer = await inTime(turnDeviceOff(subscription.endpoint), SIGN_OUT_MS)
            if (answer?.removed === false) on = false // it was removed from the list on another device
        }
    } catch {
        // see dropSubscription
    }
    if (everywhere) note(user, { on: false })
    else if (mine) note(user, { on: on || unfinished })
    await dropSubscription()
}

/**
 * When the site opens. Brings what the server knows up to date, and returns whether this device is on for this person. `devices` and `key`:
 * the server's answer.
 *   it was on when they signed out here   on again
 *   the page was closed too early         it is finished
 *   someone else has signed in here       off: they are asked
 *   the browser has a new address         it replaces the old one, also after a change of our keys
 *   removed from the list elsewhere       off here too
 */
export const sync = async (user, { key, devices }) => {
    const mine = thisDevice()
    const subscription = await currentSubscription()
    if (mine?.user !== user) {
        if (mine || subscription) await dropSubscription()
        if (!wasOn(user)) return null
    }
    if (!key) return null // the server can't send at the moment; when it can, everything is as before
    if (window.Notification.permission !== 'granted') {
        note(user, { on: false })
        await turnOff()
        return null
    }
    const same = mine?.user === user && subscription && mine.endpoint === subscription.endpoint
    if (same && madeWith(subscription, key)) {
        if (devices.some((d) => d.id === mine.id)) return mine.id
        neverAsk(user) // most likely by hand; the server can't tell it from an address that has expired
        await dropSubscription()
        return null
    }
    return isUnfinished(user) ? turnOn(user, key) : start(user, key)
}

const lately = (time, now) => time !== undefined && now - time < BOX_AGAIN_MS

/** The question after "Notify me": once, and not again on this device for 30 days, nor for 7 days after the box. */
export const mayAsk = (user, now = Date.now()) => !(now - read(ASKED) < ASK_AGAIN_MS) && !lately(about(user).at, now)
export const asked = (user, now = Date.now()) => {
    write(ASKED, now)
    note(user, { small: now })
}

/** The box: twice at most, 7 days apart, and not for 7 days after the question above. Not if it is on or being turned on, also in another tab. */
export const mayAskInBox = (user, now = Date.now()) => {
    const { times = 0, at, small, never, on } = about(user)
    return !never && !on && thisDevice()?.user !== user && times < BOX_TIMES && !lately(at, now) && !lately(small, now)
}

/** The box opens now. It counts from here on, so that closing the page is an answer too. False if this can't be remembered: then it must not open. */
export const askedInBox = (user, now = Date.now()) => {
    note(user, { times: (about(user).times ?? 0) + 1, at: now })
    return about(user).at === now
}
