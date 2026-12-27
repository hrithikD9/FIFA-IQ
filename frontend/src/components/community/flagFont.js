import { polyfillCountryFlagEmojis } from 'country-flag-emoji-polyfill'
import flags from 'country-flag-emoji-polyfill/dist/TwemojiCountryFlags.woff2?url' // eslint-disable-line import/no-unresolved -- Vite's ?url

let added = false

/** Windows has no flags: Chrome and Edge show two letters. Only there, this adds a font with flags. It loads when the first flag is shown. */
export const addFlagFont = () => {
    if (added) return
    added = true
    try {
        polyfillCountryFlagEmojis('Twemoji Country Flags', new URL(flags, window.location.href).href)
    } catch {
        // No canvas to find out: the flags stay as they are.
    }
}
