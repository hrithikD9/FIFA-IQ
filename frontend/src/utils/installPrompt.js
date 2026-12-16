/**
 * "Install app": the browser's install prompt (Chrome, Edge, Samsung Internet), kept from the
 * moment the page loads because it fires only once and early. iPhone and iPad have no prompt:
 * there the app is added from the Share menu, so we show a hint instead.
 */
let deferred = null
let installed = false
const listeners = new Set()
const emit = () => listeners.forEach((listener) => listener())

/** Running as the installed app (home screen icon), not in a browser tab. */
export const isStandalone = () =>
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true)

/** iPhone or iPad (iPadOS reports itself as a Mac with a touch screen). */
export const isIos = () => {
    const { userAgent = '', platform = '', maxTouchPoints = 0 } = window.navigator
    return /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)
}

export function listenForInstall(target = window) {
    const onPrompt = (e) => {
        e.preventDefault() // we show our own button instead of the browser's mini-infobar
        deferred = e
        emit()
    }
    const onInstalled = () => {
        deferred = null
        installed = true
        emit()
    }
    target.addEventListener('beforeinstallprompt', onPrompt)
    target.addEventListener('appinstalled', onInstalled)
    return () => {
        target.removeEventListener('beforeinstallprompt', onPrompt)
        target.removeEventListener('appinstalled', onInstalled)
        deferred = null
        installed = false
    }
}

export const subscribeInstall = (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

/** 'prompt' (show the Install button), 'ios' (show the Share hint) or null (show nothing). */
export const installState = () => {
    if (installed || isStandalone()) return null
    if (deferred) return 'prompt'
    return isIos() ? 'ios' : null
}

export async function promptInstall() {
    const event = deferred
    if (!event) return
    deferred = null // a prompt can be shown only once
    emit()
    await event.prompt()
}
