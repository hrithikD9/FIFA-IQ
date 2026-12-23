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

let optionalLoads = 0 // in progress now

/**
 * Loads a chunk the page works without (`load` is the dynamic import): a failure only rejects
 * the promise, and never reloads the page. The error itself can't tell which chunk it was:
 * Safari's message doesn't name the file.
 */
export const loadOptional = async (load) => {
    optionalLoads += 1
    try {
        return await load()
    } finally {
        optionalLoads -= 1
    }
}

/**
 * Vite reports a dynamic import whose files failed to load; recover instead of throwing.
 * (A needed chunk that fails during an optional load still recovers, in AppErrorBoundary.)
 */
export function listenForPreloadErrors() {
    window.addEventListener('vite:preloadError', (event) => {
        if (optionalLoads === 0 && recover()) event.preventDefault()
    })
}
