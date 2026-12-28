import { useCallback, useLayoutEffect, useRef } from 'react'

const browserKeepsPlace = () => Boolean(window.CSS?.supports?.('overflow-anchor', 'auto'))

/**
 * The last part of a page must not move while someone reads or writes there and the page above it grows. Most browsers see to
 * that (scroll anchoring); Safari didn't for a long time. Returns the ref for the page.
 */
export function useKeepLastInPlace() {
    const page = useRef(null)
    const top = useRef(null)
    const measure = useCallback(() => {
        top.current = page.current?.lastElementChild?.getBoundingClientRect().top ?? null
    }, [])

    useLayoutEffect(() => {
        if (browserKeepsPlace()) return
        const before = top.current
        measure()
        // Only when it is on the screen, or above it.
        if (before != null && top.current != null && top.current !== before && before < window.innerHeight) {
            window.scrollBy({ top: top.current - before, behavior: 'instant' })
            measure()
        }
    })

    useLayoutEffect(() => {
        if (browserKeepsPlace()) return undefined
        window.addEventListener('scroll', measure, { passive: true })
        window.addEventListener('resize', measure)
        return () => {
            window.removeEventListener('scroll', measure)
            window.removeEventListener('resize', measure)
        }
    }, [measure])

    return page
}
