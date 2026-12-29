import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import GoalCard from './notifications/GoalCard'
import RedCard from './notifications/RedCard'
import { ToastContext } from './toast-context'
import { isTourOpen, onTourClose } from '../utils/tourGate'

// Minimal, dependency-free toast system. Provides a `useToast()` hook exposing
// `push({ type, title, message, duration, action, quietAction, onOpen })` and convenience
// wrappers. Toasts auto-dismiss after a timeout (`duration: 0` keeps one open; hovering or focusing one
// restarts its timer when you leave) and render in a fixed host, at most MAX_TOASTS at once
// (the oldest goes first): just below the app header on small screens, newest on top, and at
// the bottom-right from `sm` up. `action` ({ label, onClick }) adds a button and `quietAction`
// a small text button after it; `onOpen` makes the toast's text a button that opens something.
// `card` shows it as a goal card or a red card (cardOf in utils/notifications.js), unless maxCards() are up already: then it is an ordinary toast.
// Toasts that arrive while a tour is open are held, and shown when it closes.

const TOAST_DURATION_MS = 4200
const MAX_TOASTS = 3
// Goal and red cards at once, so that they never cover the page: on a phone two would.
const maxCards = () => (window.matchMedia?.('(max-width: 639px)').matches ? 1 : 2)

const VARIANT_STYLES = {
    success: {
        accent: 'text-emerald-700 dark:text-emerald-300',
        bar: 'bg-emerald-600 dark:bg-emerald-400',
        icon: (
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
        ),
    },
    error: {
        accent: 'text-rose-700 dark:text-rose-300',
        bar: 'bg-rose-600 dark:bg-rose-400',
        icon: (
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
        ),
    },
    info: {
        accent: 'text-fi-accent dark:text-[#ADC6FF]',
        bar: 'bg-fi-accent dark:bg-[#ADC6FF]',
        icon: (
            <path strokeLinecap="round" strokeLinejoin="round" d="m11.25 11.25.041-.02a.75.75 0 0 1 1.063.852l-.708 2.836a.75.75 0 0 0 1.063.853l.041-.021M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-3.75h.008v.008H12V8.25Z" />
        ),
    },
    announcement: {
        accent: 'text-amber-600 dark:text-amber-300',
        bar: 'bg-amber-500 dark:bg-amber-300',
        icon: (
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.34 15.84c-.688-.06-1.386-.09-2.09-.09H7.5a4.5 4.5 0 1 1 0-9h.75c.704 0 1.402-.03 2.09-.09m0 9.18c.253.962.584 1.892.985 2.783.247.55.06 1.21-.463 1.511l-.657.38c-.551.318-1.26.117-1.527-.461a20.845 20.845 0 0 1-1.44-4.282m3.102.069a18.03 18.03 0 0 1-.59-4.59c0-1.586.205-3.124.59-4.59m0 9.18a23.848 23.848 0 0 1 8.835 2.535M10.34 6.66a23.847 23.847 0 0 0 8.835-2.535m0 0A23.74 23.74 0 0 0 18.795 3m.38 1.125a23.91 23.91 0 0 1 1.014 5.395m-1.014 8.855c-.118.38-.245.754-.38 1.125m.38-1.125a23.91 23.91 0 0 0 1.014-5.395m0-3.46c.495.413.811 1.035.811 1.73 0 .695-.316 1.317-.811 1.73m0-3.46a24.347 24.347 0 0 1 0 3.46" />
        ),
    },
}

const ToastText = ({ toast }) => (
    <>
        {toast.title && <span className="block text-sm font-bold text-fi-strong">{toast.title}</span>}
        {toast.message && <span className="mt-0.5 block text-sm leading-5 text-fi-text dark:text-[#C2C6D6]">{toast.message}</span>}
    </>
)

export const ToastProvider = ({ children }) => {
    const [toasts, setToasts] = useState([])
    const idRef = useRef(0)
    const timers = useRef(new Map()) // id -> timeout
    const held = useRef([]) // the newest MAX_TOASTS that arrived during a tour

    const stopTimer = useCallback((id) => {
        window.clearTimeout(timers.current.get(id))
        timers.current.delete(id)
    }, [])

    const dismiss = useCallback(
        (id) => {
            stopTimer(id)
            held.current = held.current.filter((toast) => toast.id !== id)
            setToasts((prev) => prev.filter((toast) => toast.id !== id))
        },
        [stopTimer],
    )

    const startTimer = useCallback(
        (id, duration) => {
            stopTimer(id)
            if (duration > 0) timers.current.set(id, window.setTimeout(() => dismiss(id), duration))
        },
        [dismiss, stopTimer],
    )

    const show = useCallback(
        (toast) => {
            setToasts((prev) => {
                const card = prev.filter((t) => t.card).length < maxCards() ? toast.card : null
                const next = [...prev, { ...toast, card }]
                next.slice(0, -MAX_TOASTS).forEach((old) => stopTimer(old.id))
                return next.slice(-MAX_TOASTS)
            })
            startTimer(toast.id, toast.duration)
        },
        [startTimer, stopTimer],
    )

    const push = useCallback(
        ({ type = 'info', title, message, duration = TOAST_DURATION_MS, action, quietAction, onOpen, card }) => {
            idRef.current += 1
            const toast = { id: idRef.current, type, title, message, action, quietAction, onOpen, card, duration }
            if (isTourOpen()) held.current = [...held.current, toast].slice(-MAX_TOASTS)
            else show(toast)
            return toast.id
        },
        [show],
    )

    useEffect(
        () =>
            onTourClose(() => {
                const waiting = held.current
                held.current = []
                waiting.forEach(show)
            }),
        [show],
    )

    const value = useMemo(
        () => ({
            push,
            dismiss,
            success: (title, message) => push({ type: 'success', title, message }),
            error: (title, message) => push({ type: 'error', title, message }),
            info: (title, message) => push({ type: 'info', title, message }),
        }),
        [push, dismiss],
    )

    return (
        <ToastContext.Provider value={value}>
            {children}
            <div
                aria-live="polite"
                className="pointer-events-none fixed inset-x-4 top-[calc(5.5rem+env(safe-area-inset-top))] z-[100] flex flex-col-reverse gap-3 sm:inset-x-auto sm:top-auto sm:right-6 sm:bottom-6 sm:w-full sm:max-w-sm sm:flex-col"
            >
                {toasts.map((toast) => {
                    const Card = toast.card?.card === 'red' ? RedCard : GoalCard
                    const variant = VARIANT_STYLES[toast.type] ?? VARIANT_STYLES.info
                    const open = () => {
                        dismiss(toast.id)
                        toast.onOpen()
                    }
                    return (
                        <div
                            key={toast.id}
                            data-toast={toast.duration > 0 ? 'timed' : 'open'}
                            onMouseEnter={() => stopTimer(toast.id)}
                            onMouseLeave={() => startTimer(toast.id, toast.duration)}
                            onFocus={() => stopTimer(toast.id)}
                            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && startTimer(toast.id, toast.duration)}
                            className={`fi-toast-in pointer-events-auto relative overflow-hidden rounded-2xl border border-fi-border bg-fi-surface dark:border-[#2B3244] dark:bg-[#171B26] shadow-2xl ${toast.card ? '' : 'p-4 pr-10'}`}
                        >
                            {toast.card ? (
                                <Card data={toast.card} onOpen={toast.onOpen && open} />
                            ) : (
                                <>
                                    <span className={`absolute inset-y-0 left-0 w-1 ${variant.bar}`} />
                                    <div className="flex items-start gap-3">
                                        <svg
                                            className={`mt-0.5 size-5 shrink-0 ${variant.accent}`}
                                            xmlns="http://www.w3.org/2000/svg"
                                            fill="none"
                                            viewBox="0 0 24 24"
                                            strokeWidth={1.8}
                                            stroke="currentColor"
                                        >
                                            {variant.icon}
                                        </svg>
                                        <div className="min-w-0">
                                            {toast.onOpen ? (
                                                <button
                                                    type="button"
                                                    onClick={open}
                                                    className="block w-full rounded-md text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fi-accent"
                                                >
                                                    <ToastText toast={toast} />
                                                </button>
                                            ) : (
                                                <ToastText toast={toast} />
                                            )}
                                            {toast.action && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        dismiss(toast.id)
                                                        toast.action.onClick()
                                                    }}
                                                    className="mt-2 inline-flex min-h-9 items-center rounded-lg bg-fi-accent px-3 text-sm font-semibold text-fi-on-accent hover:bg-fi-accent-hover"
                                                >
                                                    {toast.action.label}
                                                </button>
                                            )}
                                            {toast.quietAction && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        dismiss(toast.id)
                                                        toast.quietAction.onClick()
                                                    }}
                                                    className="mt-2 ml-1 inline-flex min-h-9 items-center rounded-lg px-2 text-xs font-medium text-fi-muted hover:text-fi-strong hover:underline"
                                                >
                                                    {toast.quietAction.label}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </>
                            )}
                            <button
                                type="button"
                                aria-label="Dismiss notification"
                                onClick={() => dismiss(toast.id)}
                                className={`absolute right-2 top-2 z-10 rounded-md p-1 transition-colors ${toast.card ? 'text-white hover:bg-white/15' : 'text-fi-muted dark:text-[#8C909F] hover:bg-fi-strong/5 hover:text-fi-strong'}`}
                            >
                                <svg className="size-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>
                    )
                })}
            </div>
        </ToastContext.Provider>
    )
}

