import { useEffect, useRef, useState } from 'react'
import { useApi } from './useApi'

const EVERY_MS = 60_000

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** The row the user is in, if it is one of this list: see useFreshApi. */
const focusedRow = (list) => document.activeElement?.closest(`[data-list="${list}"] [data-row]`)?.dataset.row

/**
 * The new answer without disturbing the user: rows that didn't change stay the same objects, all keep their place, new ones
 * come last, and the row the user is in stays until they leave it. Returns `old` itself if nothing changed.
 */
const merge = (old, answer, list, id) => {
    const now = new Map(answer[list].map((row) => [row[id], row]))
    const known = new Set(old[list].map((row) => row[id]))
    const inUse = focusedRow(list)
    const rows = old[list]
        .filter((row) => now.has(row[id]) || String(row[id]) === inUse)
        .map((row) => (now.has(row[id]) && !same(row, now.get(row[id])) ? now.get(row[id]) : row))
        .concat(answer[list].filter((row) => !known.has(row[id])))
    const unchanged = rows.length === old[list].length && rows.every((row, i) => row === old[list][i])
    return unchanged ? old : { ...answer, [list]: rows }
}

/**
 * useApi() for a list that also updates itself: once a minute while the tab is visible, and at once when it is visible again.
 * This is quiet: `loading` stays false, and a check that fails changes nothing. The data is { [list]: rows }, and `id` is
 * the name of the rows' own key. The panel marks its content with data-list={list} and each row with data-row={row[id]}.
 */
export function useFreshApi(key, loader, list, id) {
    const query = useApi(key, loader)
    const loaded = query.data ?? query.error // a new object after each load
    const [update, setUpdate] = useState({ of: null, data: null })
    const updated = loaded !== null && update.of === loaded
    const data = updated ? update.data : query.data
    const latest = useRef(null)

    useEffect(() => {
        latest.current = { loader, loaded, data, loading: query.loading }
    })

    useEffect(() => {
        const controller = new AbortController()
        let timer = null
        let running = false
        const check = async () => {
            if (running || document.visibilityState !== 'visible') return
            clearTimeout(timer)
            running = true
            const { loader: load, loaded: before, loading } = latest.current
            try {
                const answer = loading ? null : await load(controller.signal)
                const { loaded: of, data: shown, loading: reloading } = latest.current
                // Not if it was loaded again meanwhile: this answer may be older. Nor while the user is at "Try again".
                if (answer && !controller.signal.aborted && of === before && !reloading) {
                    if (shown) {
                        const next = merge(shown, answer, list, id)
                        if (next !== shown) setUpdate({ of, data: next })
                    } else if (!document.activeElement?.closest(`[data-list="${list}"]`)) {
                        setUpdate({ of, data: answer })
                    }
                }
            } catch {
                // What is shown stays; the next check is in a minute.
            }
            running = false
            if (!controller.signal.aborted) timer = setTimeout(check, EVERY_MS)
        }
        timer = setTimeout(check, EVERY_MS)
        document.addEventListener('visibilitychange', check)
        return () => {
            controller.abort()
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', check)
        }
    }, [list, id])

    return { ...query, data, error: updated ? null : query.error }
}
