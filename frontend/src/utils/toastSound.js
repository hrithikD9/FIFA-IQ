// Short chimes for in-app toasts, made with the Web Audio API (no audio files). Browsers
// only let a page start audio after the user interacts with it, so the AudioContext is
// created (or resumed) on a click or tap, never before; until then toasts stay silent.

import { isTourOpen, onTourClose } from './tourGate'

export const SOUND_THROTTLE_MS = 2000 // at most one chime per 2 s, however many toasts arrive

// Notes between 800 and 2000 Hz, which small phone speakers play well.
const CHIMES = {
    soft: { wave: 'sine', notes: [880, 1174.66] }, // A5 → D6: reminders, notifications
    bright: { wave: 'triangle', notes: [1046.5, 1567.98] }, // C6 → G6: goals, full time
    message: { wave: 'triangle', notes: [1567.98, 1174.66, 1567.98], gap: 0.09, length: 0.14 }, // G6, D6, G6: three quick taps, for Community
}
const NOTE_GAP_S = 0.17 // the next note starts after this
const NOTE_S = 0.45 // each note rings for this long; the two-note chimes last 0.62 s
const ATTACK_S = 0.008
const NOTE_LEVEL = 0.5
// Evens out the attack and the overlap of the two notes, so the chime can be loud without
// clipping. With the make-up gain browsers add, it peaks at about 0.55 of full scale.
const COMPRESSOR = { threshold: -24, knee: 12, ratio: 4, attack: 0.003, release: 0.15 }

let ctx = null
let output = null // the compressor, shared so that overlapping chimes (previews) don't clip either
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
            output = ctx.createDynamicsCompressor()
            Object.entries(COMPRESSOR).forEach(([name, value]) => (output[name].value = value))
            output.connect(ctx.destination)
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
 * Plays the `soft`, `bright` or `message` chime if audio is unlocked, the tab is visible and no chime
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
        const { gap = NOTE_GAP_S, length = NOTE_S } = chime
        chime.notes.forEach((freq, i) => {
            const start = t0 + i * gap
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.type = chime.wave
            osc.frequency.value = freq
            gain.gain.setValueAtTime(0.0001, start)
            gain.gain.exponentialRampToValueAtTime(NOTE_LEVEL, start + ATTACK_S)
            gain.gain.exponentialRampToValueAtTime(NOTE_LEVEL / 10, start + length - 0.05) // ring
            gain.gain.exponentialRampToValueAtTime(0.0001, start + length) // end without a click
            osc.connect(gain).connect(output)
            osc.start(start)
            osc.stop(start + length + 0.02)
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
