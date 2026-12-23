// Short chimes for in-app toasts, made with the Web Audio API (no audio files). Browsers
// only let a page start audio after the user interacts with it, so the AudioContext is
// created (or resumed) on a click or tap, never before; until then toasts stay silent.

import { isTourOpen, onTourClose } from './tourGate'

export const SOUND_THROTTLE_MS = 2000 // at most one chime per 2 s, however many toasts arrive

const CHIMES = {
    soft: { wave: 'sine', notes: [659.25, 880], gain: 0.05 }, // E5 → A5: reminders, notifications
    bright: { wave: 'triangle', notes: [880, 1318.5], gain: 0.06 }, // A5 → E6: goals, full time
}
const NOTE_GAP_S = 0.12 // second note starts after this
const NOTE_S = 0.22 // each note fades out over this; the whole chime lasts ~0.36 s

let ctx = null
let lastPlayed = -Infinity
let armed = false
let held = null // the chime to play when the open tour closes

const unlock = () => {
    if (ctx?.state === 'running') return
    // Only during a real user activation, so the browser never warns about blocked audio.
    if (navigator.userActivation && !navigator.userActivation.isActive) return
    try {
        if (!ctx) {
            const AudioContextClass = window.AudioContext ?? window.webkitAudioContext
            if (!AudioContextClass) return
            ctx = new AudioContextClass()
        }
        if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    } catch {
        ctx = null // no audio in this browser: toasts stay silent
    }
}

/** Waits for the user's first click or tap (and later ones, if the browser suspends audio). */
export const armToastSound = () => {
    if (armed || typeof document === 'undefined') return
    armed = true
    document.addEventListener('click', unlock, { capture: true, passive: true })
}

/**
 * Plays the `soft` or `bright` chime if audio is unlocked, the tab is visible and no chime
 * played in the last 2 s (`preview` ignores that wait). While a tour is open the toasts are
 * held, so one chime waits with them (bright if any of them was). Returns whether it played.
 */
export const playToastSound = (kind = 'soft', { preview = false } = {}) => {
    if (isTourOpen()) {
        if (held !== 'bright') held = kind
        return false
    }
    if (!ctx || ctx.state !== 'running' || document.visibilityState !== 'visible') return false
    const now = Date.now()
    if (!preview && now - lastPlayed < SOUND_THROTTLE_MS) return false
    lastPlayed = now
    const chime = CHIMES[kind] ?? CHIMES.soft
    try {
        const t0 = ctx.currentTime
        chime.notes.forEach((freq, i) => {
            const start = t0 + i * NOTE_GAP_S
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.type = chime.wave
            osc.frequency.value = freq
            gain.gain.setValueAtTime(0.0001, start)
            gain.gain.exponentialRampToValueAtTime(chime.gain, start + 0.015)
            gain.gain.exponentialRampToValueAtTime(0.0001, start + NOTE_S)
            osc.connect(gain).connect(ctx.destination)
            osc.start(start)
            osc.stop(start + NOTE_S + 0.02)
        })
    } catch {
        return false
    }
    return true
}

onTourClose(() => {
    const kind = held
    held = null
    if (kind) playToastSound(kind)
})

/** For tests: forget the AudioContext, the throttle and the listener. */
export const resetToastSound = () => {
    if (typeof document !== 'undefined') document.removeEventListener('click', unlock, { capture: true })
    ctx = null
    lastPlayed = -Infinity
    armed = false
    held = null
}

const SOUND_KEY = 'fi-toast-sound'

/** The "Notification sound" switch, per user in this browser. On unless turned off. */
export const soundWanted = (userId) => {
    try {
        return window.localStorage.getItem(`${SOUND_KEY}:${userId ?? 'guest'}`) !== 'off'
    } catch {
        return true
    }
}

export const setSoundWanted = (userId, on) => {
    try {
        window.localStorage.setItem(`${SOUND_KEY}:${userId ?? 'guest'}`, on ? 'on' : 'off')
    } catch {
        // storage blocked: the choice lasts for this page only
    }
}
