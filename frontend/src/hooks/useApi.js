import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Run an async loader whenever `key` changes, with abort on change/unmount.
 *
 * `loader(signal, shown)` must return a promise; `shown` is the data on the page while the same
 * key is loaded again, else null. Pass `key = null` to skip loading.
 * Returns { data, error, loading, reload }. During a reload the previous data
 * stays visible while `loading` is true.
 */
export function useApi(key, loader) {
    const loaderRef = useRef(loader)
    const shownRef = useRef(null)
    const [reloadToken, setReloadToken] = useState(0)
    const [state, setState] = useState({ key: null, token: -1, data: null, error: null })

    // Data for a previous key is never shown as current.
    const sameKey = state.key === key
    const data = sameKey ? state.data : null

    useEffect(() => {
        loaderRef.current = loader
        shownRef.current = data
    })

    useEffect(() => {
        if (key == null) return undefined
        const controller = new AbortController()

        loaderRef.current(controller.signal, shownRef.current).then(
            (data) => {
                if (!controller.signal.aborted) setState({ key, token: reloadToken, data, error: null })
            },
            (error) => {
                if (!controller.signal.aborted) setState({ key, token: reloadToken, data: null, error })
            },
        )

        return () => controller.abort()
    }, [key, reloadToken])

    const reload = useCallback(() => setReloadToken((n) => n + 1), [])

    return {
        data,
        error: sameKey ? state.error : null,
        loading: key != null && (!sameKey || state.token !== reloadToken),
        reload,
    }
}
