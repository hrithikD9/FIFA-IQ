import React, { useSyncExternalStore } from 'react'
import { WifiOff } from 'lucide-react'

const subscribe = (listener) => {
    window.addEventListener('online', listener)
    window.addEventListener('offline', listener)
    return () => {
        window.removeEventListener('online', listener)
        window.removeEventListener('offline', listener)
    }
}
const isOnline = () => window.navigator.onLine

/** A bar along the bottom while the device has no connection (toasts sit above it); pages keep what they already loaded. */
const OfflineBanner = () => {
    const online = useSyncExternalStore(subscribe, isOnline)
    if (online) return null
    return (
        <div
            role="status"
            className="fixed inset-x-0 bottom-0 z-[90] flex items-center justify-center gap-2 bg-fi-momentum px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] text-center text-sm font-semibold text-fi-on-accent"
        >
            <WifiOff className="size-4 shrink-0" aria-hidden="true" />
            You&apos;re offline. What&apos;s on screen stays; new scores and answers need a connection.
        </div>
    )
}

export default OfflineBanner
