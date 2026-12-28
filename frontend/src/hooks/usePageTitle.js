import { useEffect } from 'react'

const SITE = 'FIFA-IQ'

/** The page's name in the browser tab. Without one (its data isn't there yet), and after leaving the page, only "FIFA-IQ". */
export function usePageTitle(name) {
    useEffect(() => {
        document.title = name ? `${name} · ${SITE}` : SITE
        return () => {
            document.title = SITE
        }
    }, [name])
}
