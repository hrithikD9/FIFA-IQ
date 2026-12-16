// Recovery from a failed chunk or asset load (e.g. a tab still running a build whose hashed
// files a redeploy removed). The logic, with its reload-loop guard, lives in index.html's
// inline boot guard so it also works when the app bundle itself fails to load.

const CHUNK_ERROR =
    /ChunkLoadError|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i

export const isChunkLoadError = (error) => CHUNK_ERROR.test(`${error?.name ?? ''} ${error?.message ?? ''}`)

/** Reload (once, then with the service worker and caches cleared). False if that was already tried. */
export const recover = () => window.__fifaRecover?.() ?? false

/** Remove the service worker and its caches, then reload. */
export const hardReload = () => (window.__fifaHardReload ? window.__fifaHardReload() : window.location.reload())

/** Vite reports a dynamic import whose files failed to load; recover instead of throwing. */
export function listenForPreloadErrors() {
    window.addEventListener('vite:preloadError', (event) => {
        if (recover()) event.preventDefault()
    })
}
