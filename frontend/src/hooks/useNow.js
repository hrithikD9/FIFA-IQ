import { useCallback, useSyncExternalStore } from 'react'

/*
 * One clock for every countdown on the page. It ticks every second while at least one
 * countdown needs seconds (under 1 h to kick-off and on screen), otherwise every minute,
 * and not at all while the tab is hidden or nothing uses it. Coming back to the tab
 * updates it at once.
 */

const users = new Map() // React's change callback -> needs seconds
let now = Date.now()
let timer = null
let period = 0
let listening = false

const tick = () => {
    now = Date.now()
    users.forEach((_, onChange) => onChange())
}

const reschedule = () => {
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
    const wanted = !users.size || hidden ? 0 : [...users.values()].some(Boolean) ? 1000 : 60_000
    if (wanted === period) return
    clearInterval(timer)
    timer = wanted ? setInterval(tick, wanted) : null
    period = wanted
}

const onVisibility = () => {
    if (document.visibilityState === 'visible') tick()
    reschedule()
}

const getNow = () => now

/** The clock's last reading, for deciding whether to ask for seconds (doesn't subscribe). */
export const lastNow = getNow

/** The shared current time (ms). `seconds`: this caller needs it every second. */
export function useNow(seconds = false) {
    const subscribe = useCallback(
        (onChange) => {
            if (!listening && typeof document !== 'undefined') {
                document.addEventListener('visibilitychange', onVisibility)
                listening = true
            }
            users.set(onChange, seconds)
            now = Date.now() // React sees the fresh time right after subscribing
            reschedule()
            return () => {
                users.delete(onChange)
                reschedule()
            }
        },
        [seconds],
    )
    return useSyncExternalStore(subscribe, getNow)
}

/** Tests only: how often the clock ticks now (0, 1000 or 60000 ms). */
export const clockPeriod = () => period
