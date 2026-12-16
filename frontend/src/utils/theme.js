/*
 * Light / dark theme. The choice ("light", "dark" or "system") is saved in localStorage;
 * "system" follows the device and is the default. Without a device preference it is dark.
 * index.html runs the same logic inline before React renders, so the first paint is right.
 */

export const THEME_KEY = 'fifa-iq-theme'
export const PREFERENCES = ['light', 'dark', 'system']
const LIGHT_QUERY = '(prefers-color-scheme: light)'

export const readPreference = (storage = globalThis.localStorage) => {
    try {
        const saved = storage?.getItem(THEME_KEY)
        return PREFERENCES.includes(saved) ? saved : 'system'
    } catch {
        return 'system' // storage blocked (private mode, tests)
    }
}

export const savePreference = (preference, storage = globalThis.localStorage) => {
    try {
        storage?.setItem(THEME_KEY, preference)
    } catch {
        // not saved: the choice still applies until the page is reloaded
    }
}

export const systemQuery = (matchMedia = globalThis.matchMedia) => {
    try {
        return typeof matchMedia === 'function' ? matchMedia(LIGHT_QUERY) : null
    } catch {
        return null
    }
}

/** "light" or "dark" for a preference; "system" asks the device, falling back to dark. */
export const resolveTheme = (preference, matchMedia = globalThis.matchMedia) => {
    if (preference === 'light' || preference === 'dark') return preference
    return systemQuery(matchMedia)?.matches ? 'light' : 'dark'
}

/** The browser and phone status bar colour for each theme (the page background). */
export const BAR_COLOURS = { light: '#F4F6FB', dark: '#0B0D14' }

export const applyTheme = (theme, root = globalThis.document?.documentElement) => {
    if (!root) return
    root.classList.remove('light', 'dark')
    root.classList.add(theme)
    root.style.colorScheme = theme
    root.ownerDocument?.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOURS[theme])
}
