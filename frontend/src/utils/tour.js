import { TOURS } from './tours'

/*
 * Which page tours a user has seen, what a tour shows, and when one may start.
 *
 * "Seen" is one object, { round, dashboard: true, live: true, ... } (or all: true after "Skip
 * all tours"), kept in two places: user_metadata.onboarding_tours (follows the account to
 * other devices) and localStorage per user id (works even if saving to Supabase fails).
 * "Replay tours" starts a new round: the higher round wins, so the flags another browser
 * kept from an older round no longer count.
 */

export const TOURS_KEY = 'onboarding_tours'
const LEGACY_FLAG = 'onboarding_tour_done' // before the page tours: the dashboard's only

const storageKey = (userId) => `fi-tours:${userId}`
const legacyKey = (userId) => `fi-tour-done:${userId}`
const memory = new Map() // user id -> JSON, for when storage is blocked

// Users can edit their own metadata and storage: keep a valid round and flags that are `true`.
const clean = (value) => {
    const flags = value && typeof value === 'object' ? Object.entries(value).filter(([, v]) => v === true) : []
    return { ...Object.fromEntries(flags), round: Number.isInteger(value?.round) && value.round > 0 ? value.round : 0 }
}

const withLegacy = (tours, done) => (done && tours.round === 0 ? { ...tours, dashboard: true } : tours)

const onAccount = (user) => withLegacy(clean(user.user_metadata?.[TOURS_KEY]), user.user_metadata?.[LEGACY_FLAG] === true)

const inBrowser = (userId) => {
    let saved = memory.get(userId)
    let legacy = false
    try {
        saved = window.localStorage.getItem(storageKey(userId)) ?? saved
        legacy = window.localStorage.getItem(legacyKey(userId)) === '1'
    } catch {
        // blocked: what this page remembers
    }
    try {
        return withLegacy(clean(JSON.parse(saved ?? 'null')), legacy)
    } catch {
        return withLegacy(clean(null), legacy)
    }
}

const keepInBrowser = (userId, tours) => {
    const json = JSON.stringify(tours)
    memory.set(userId, json)
    try {
        window.localStorage.setItem(storageKey(userId), json)
    } catch {
        // Private mode: the account still records it.
    }
}

/** The newer round, or both sets of flags when the round is the same. */
export const mergeTours = (a, b) => (a.round === b.round ? { ...a, ...b } : a.round > b.round ? a : b)

/** What this user has seen, from the account and this browser. */
export const seenTours = (user) => mergeTours(onAccount(user), inBrowser(user.id))

export const isTourSeen = (user, id) => {
    const seen = seenTours(user)
    return Boolean(seen.all || seen[id])
}

/**
 * Applies `change` to what the user has seen: at once in this browser, then on the account.
 * Supabase replaces a nested object as a whole, so the account's latest copy is read first
 * and merged. Best effort: this browser remembers it even if saving fails.
 */
const record = async (supabase, user, change) => {
    const before = seenTours(user)
    keepInBrowser(user.id, change(before))
    try {
        const { data } = await supabase.auth.getUser()
        const latest = data?.user?.id === user.id ? data.user : user
        const saved = onAccount(latest)
        const next = mergeTours(change(mergeTours(saved, before)), inBrowser(user.id))
        keepInBrowser(user.id, next)
        if (next.round === saved.round && Object.keys(next).every((k) => k in saved)) return // already there
        await supabase.auth.updateUser({ data: { [TOURS_KEY]: next } })
    } catch {
        // offline: see above
    }
}

export const markTourSeen = (supabase, user, id) => record(supabase, user, (seen) => ({ ...seen, [id]: true }))
export const skipAllTours = (supabase, user) => record(supabase, user, (seen) => ({ ...seen, all: true }))
/** Every page shows its tour again on the next visit, on every device. */
export const replayTours = (supabase, user) => record(supabase, user, (seen) => ({ round: seen.round + 1 }))

// Hidden copies (the closed mobile drawer is inert and aria-hidden) don't count.
const usable = (el) => !el.closest('[inert], [aria-hidden="true"]')

export const findTarget = (selector, root = document) => [...root.querySelectorAll(selector)].find(usable) ?? null

/** A page's steps for what is on it now, in driver.js's shape. */
export const tourSteps = (id, root = document) =>
    TOURS[id]
        .filter((s) => (!s.unless || !findTarget(s.unless, root)) && (!s.onlyIf || findTarget(s.onlyIf, root)))
        .map((s) => ({ step: s, element: s.target ? findTarget(s.target, root) : null }))
        .filter(({ step, element }) => !step.target || element)
        .map(({ step, element }) => ({
            ...(element ? { element } : {}),
            popover: { title: step.title, description: step.text },
        }))

// An open dialog, menu or search list, or a toast that would time out unread.
const OVERLAYS = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [data-toast="timed"]'
/** What someone types or chooses in. */
export const FIELDS = 'textarea, select, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"])'

/** An overlay, a loading placeholder, or typing in a field. */
export const pageBlocker = (root = document) => {
    // Placeholders are aria-hidden themselves. [data-lazy] ones load only when scrolled to.
    const loading = [...root.querySelectorAll('[data-loading]')].find((el) => !el.closest('[data-lazy], [inert]'))
    const field = document.activeElement?.matches(FIELDS) ? document.activeElement : null
    return findTarget(OVERLAYS, root) ?? loading ?? field
}

/** Something a tour must wait for: the same, or an error. */
export const tourBlocker = (root = document) => pageBlocker(root) ?? findTarget('[role="alert"]', root)

export const SCREEN_MARGIN = 8

/**
 * Nudge a positioned popover so it keeps SCREEN_MARGIN px from every screen edge. driver.js
 * places it flush with the edge when it lines up with a button near the side (the bell,
 * the account menu); `translate` leaves driver.js's own `inset` values alone.
 */
export const keepOnScreen = (el) => {
    el.style.translate = ''
    const r = el.getBoundingClientRect()
    const { clientWidth: w, clientHeight: h } = document.documentElement
    const shift = (start, end, size) => {
        if (end > size - SCREEN_MARGIN) return Math.max(size - SCREEN_MARGIN - end, SCREEN_MARGIN - start)
        if (start < SCREEN_MARGIN) return SCREEN_MARGIN - start
        return 0
    }
    const dx = shift(r.left, r.right, w)
    const dy = shift(r.top, r.bottom, h)
    if (dx || dy) el.style.translate = `${dx}px ${dy}px`
}
