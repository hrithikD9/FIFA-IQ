import React, { useSyncExternalStore } from 'react'
import { Download, Share } from 'lucide-react'
import { installState, promptInstall, subscribeInstall } from '../../utils/installPrompt'

/**
 * "Install app" where the browser offers it; on iPhone/iPad a short Share → Add to Home Screen
 * hint. Nothing once the app is installed or when the browser can't install it.
 */
const InstallApp = ({ className = '' }) => {
    const state = useSyncExternalStore(subscribeInstall, installState)
    if (state === 'prompt') {
        return (
            <button
                type="button"
                onClick={promptInstall}
                className={`flex min-h-11 w-full items-center gap-2 rounded-xl border border-fi-border bg-fi-surface px-4 text-sm font-semibold text-fi-strong hover:border-fi-accent/50 ${className}`}
            >
                <Download className="size-4 text-fi-accent" aria-hidden="true" /> Install app
            </button>
        )
    }
    if (state === 'ios') {
        return (
            <p className={`rounded-xl border border-fi-border bg-fi-surface px-4 py-3 text-[13px] leading-relaxed text-fi-muted ${className}`}>
                <span className="font-semibold text-fi-strong">Install the app:</span> tap{' '}
                <Share className="inline size-4 align-text-bottom text-fi-accent" aria-label="Share" /> Share, then
                &ldquo;Add to Home Screen&rdquo;.
            </p>
        )
    }
    return null
}

export default InstallApp
