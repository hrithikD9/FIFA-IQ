import React, { useEffect, useRef } from 'react'
import { Scale, X } from 'lucide-react'
import PlayerCompare from './PlayerCompare'

/**
 * The player comparison in a dialog. It stays mounted after the first open
 * (hidden while closed) so the chosen players are still there next time.
 */
const CompareModal = ({ open, onClose, suggestions }) => {
    const panelRef = useRef(null)

    useEffect(() => {
        if (!open) return undefined
        // A search dropdown inside handles its own Escape first (and prevents the default).
        const onKey = (e) => e.key === 'Escape' && !e.defaultPrevented && onClose()
        document.addEventListener('keydown', onKey)
        const overflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        panelRef.current?.focus()
        return () => {
            document.removeEventListener('keydown', onKey)
            document.body.style.overflow = overflow
        }
    }, [open, onClose])

    return (
        <div className={`fixed inset-0 z-50 ${open ? 'visible' : 'invisible'}`} aria-hidden={!open} inert={!open}>
            <div
                className={`absolute inset-0 bg-black/65 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none ${open ? 'opacity-100' : 'opacity-0'}`}
                onClick={onClose}
                data-testid="compare-backdrop"
            />
            <div className="pointer-events-none absolute inset-0 flex items-end justify-center sm:items-center sm:p-6">
                <div
                    ref={panelRef}
                    tabIndex={-1}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="compare-title"
                    className={`pointer-events-auto flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-fi-border bg-fi-surface shadow-[0_30px_80px_-20px_rgba(0,0,0,0.85)] outline-none transition duration-200 ease-out motion-reduce:transition-none sm:rounded-2xl ${
                        open ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0'
                    }`}
                >
                    <header className="flex items-start justify-between gap-4 border-b border-fi-border/70 px-5 py-4 sm:px-6">
                        <div>
                            <h2 id="compare-title" className="flex items-center gap-2 font-display text-xl font-bold text-fi-strong">
                                <Scale className="size-5 text-fi-accent" aria-hidden="true" /> Player comparison
                            </h2>
                            <p className="mt-1 text-sm text-fi-muted">This season, club competitions combined, measured by position.</p>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close comparison"
                            className="grid size-9 shrink-0 place-items-center rounded-lg text-fi-muted hover:bg-fi-strong/[0.05] hover:text-fi-strong"
                        >
                            <X className="size-5" aria-hidden="true" />
                        </button>
                    </header>
                    <div className="overflow-y-auto overscroll-contain px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:px-6">
                        <PlayerCompare suggestions={suggestions} />
                    </div>
                </div>
            </div>
        </div>
    )
}

export default CompareModal
