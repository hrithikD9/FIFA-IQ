import { useEffect, useRef, useState } from 'react'
import { useApi } from './useApi'

/**
 * Headlines page by page. `load(page, signal)` gives { items, more, ... }; another `key` starts again at page 1.
 * A headline that moved on to the next page because a new one came in is listed once.
 */
export function useNewsPages(key, load) {
    const first = useApi(key, (signal) => load(1, signal))
    const [rest, setRest] = useState({ key: null, pages: [], loading: false, error: null })
    const { pages, loading, error } = rest.key === key ? rest : { pages: [], loading: false, error: null }
    const shown = useRef(key)
    useEffect(() => {
        shown.current = key
    })

    const showMore = async () => {
        setRest({ key, pages, loading: true, error: null })
        const got = await load(pages.length + 2).then(
            (page) => ({ pages: [...pages, page], error: null }),
            (failure) => ({ pages, error: failure }),
        )
        if (shown.current === key) setRest({ key, ...got, loading: false })
    }

    const items = [first.data, ...pages].flatMap((page) => page?.items ?? [])
    return {
        first: first.data,
        error: first.error,
        reload: first.reload,
        items: [...new Map(items.map((item) => [item.id, item])).values()],
        more: Boolean((pages.at(-1) ?? first.data)?.more),
        showMore,
        loadingMore: loading,
        moreError: error,
    }
}
