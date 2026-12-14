import { useEffect } from 'react'

export const LEAVE_MESSAGE = 'You have unsaved changes. Leave without saving?'

/**
 * Warn before closing or reloading the tab while `dirty`. In-app links aren't
 * intercepted: the app uses BrowserRouter, which has no navigation blocker.
 */
export function useUnsavedChanges(dirty) {
    useEffect(() => {
        if (!dirty) return undefined
        const warn = (e) => {
            e.preventDefault()
            e.returnValue = ''
        }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [dirty])
}
