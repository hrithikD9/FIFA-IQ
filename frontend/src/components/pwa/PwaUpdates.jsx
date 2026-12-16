import { useEffect } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { useToast } from '../useToast'

const CHECK_EVERY_MS = 60 * 60 * 1000

/**
 * Registers the service worker (production builds only, unless VITE_PWA_DEV=true) and, when a
 * new version has been deployed, offers "Refresh". It checks for a new version every hour and
 * whenever the app comes back to the foreground, so nobody stays on an old build for long.
 */
const PwaUpdates = () => {
    const toast = useToast()
    const {
        needRefresh: [needRefresh],
        updateServiceWorker,
    } = useRegisterSW({
        onRegisteredSW(_url, registration) {
            if (!registration) return
            const check = () => registration.update().catch(() => {})
            setInterval(check, CHECK_EVERY_MS)
            document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check())
        },
    })

    useEffect(() => {
        if (!needRefresh) return undefined
        const id = toast.push({
            type: 'info',
            title: 'New version available',
            message: 'Refresh to get the latest FIFA-IQ.',
            duration: 0,
            action: { label: 'Refresh', onClick: () => updateServiceWorker(true) },
        })
        return () => toast.dismiss(id)
    }, [needRefresh, updateServiceWorker, toast])

    return null
}

export default PwaUpdates
