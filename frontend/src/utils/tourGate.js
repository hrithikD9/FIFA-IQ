/*
 * Whether a tour is open in this tab. Toasts and their sound wait while one is (the tour
 * covers the page and blocks clicks), and are shown when it closes.
 */

let open = false
const onClose = new Set()

export const isTourOpen = () => open

export const openTour = () => {
    open = true
}

export const closeTour = () => {
    if (!open) return
    open = false
    onClose.forEach((fn) => fn())
}

/** Runs `fn` each time a tour closes. Returns the unsubscribe function. */
export const onTourClose = (fn) => {
    onClose.add(fn)
    return () => onClose.delete(fn)
}
