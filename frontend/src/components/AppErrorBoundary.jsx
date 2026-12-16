import React, { Component } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { hardReload, isChunkLoadError, recover } from '../utils/recovery'

/**
 * The last line of defence: a crash anywhere in the app shows this screen instead of a blank
 * page. A chunk that failed to load (an out-of-date build) reloads the page automatically.
 */
class AppErrorBoundary extends Component {
    state = { error: null, reloading: false }

    static getDerivedStateFromError(error) {
        return { error }
    }

    componentDidCatch(error, info) {
        console.error('FIFA-IQ crashed:', error, info?.componentStack)
        if (isChunkLoadError(error) && recover()) this.setState({ reloading: true })
    }

    render() {
        if (!this.state.error) return this.props.children
        return (
            <main role="alert" className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-fi-bg px-6 text-center">
                <AlertTriangle className="size-8 text-fi-momentum" aria-hidden="true" />
                {this.state.reloading ? (
                    <h1 className="font-display text-xl font-bold text-fi-strong">Updating FIFA-IQ…</h1>
                ) : (
                    <>
                        <h1 className="font-display text-xl font-bold text-fi-strong">Something went wrong</h1>
                        <p className="max-w-sm text-sm text-fi-muted">FIFA-IQ hit a problem. Reloading usually fixes it.</p>
                        <button
                            type="button"
                            onClick={hardReload}
                            className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl bg-fi-accent px-5 text-sm font-semibold text-fi-on-accent hover:bg-fi-accent-hover"
                        >
                            <RefreshCw className="size-4" aria-hidden="true" /> Reload
                        </button>
                    </>
                )}
            </main>
        )
    }
}

export default AppErrorBoundary
