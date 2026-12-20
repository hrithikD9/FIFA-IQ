import { useEffect, useState } from 'react'

/** Whether the element is on screen; always true where IntersectionObserver is missing. */
export function useOnScreen(ref) {
    const supported = typeof window !== 'undefined' && 'IntersectionObserver' in window
    const [visible, setVisible] = useState(!supported)
    useEffect(() => {
        if (!supported || !ref.current) return undefined
        const observer = new window.IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
        observer.observe(ref.current)
        return () => observer.disconnect()
    }, [ref, supported])
    return visible
}
