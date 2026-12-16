import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { useToast } from '../useToast'

const CHECK_EVERY_MS = 60 * 60 * 1000

/**
 * Registers the service worker (production builds only, unless VITE_PWA_DEV=true). A new
 * version's service worker takes over as soon as it is installed (see pwa.config.js); this tab
 * keeps running the build it loaded and is offered "Refresh" rather than reloaded mid-task.
 * It checks for a new version every hour and whenever the app comes back to the foreground.
 */
const PwaUpdates = () => {
    const toast = useToast()
    const [needRefresh, setNeedRefresh] = useState(false)
    useRegisterSW({
        onNeedReload: () => setNeedRefresh(true),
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
            action: { label: 'Refresh', onClick: () => window.location.reload() },
        })
        return () => toast.dismiss(id)
    }, [needRefresh, toast])

    return null
}

export default PwaUpdates
