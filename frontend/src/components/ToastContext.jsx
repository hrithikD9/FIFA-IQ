import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ToastContext } from './toast-context'
import { isTourOpen, onTourClose } from '../utils/tourGate'

// Minimal, dependency-free toast system. Provides a `useToast()` hook exposing
// `push({ type, title, message, duration, action, onOpen })` and convenience wrappers. Toasts
// auto-dismiss after a timeout (`duration: 0` keeps one open; hovering or focusing one
// restarts its timer when you leave) and render in a fixed host, at most MAX_TOASTS at once
// (the oldest goes first): just below the app header on small screens, newest on top, and at
// the bottom-right from `sm` up. `action` ({ label, onClick }) adds a button; `onOpen` makes
// the toast's text a button that opens something. Toasts that arrive while a tour is open are
// held, and shown when it closes.

const TOAST_DURATION_MS = 4200
const MAX_TOASTS = 3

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
                const next = [...prev, toast]
                next.slice(0, -MAX_TOASTS).forEach((old) => stopTimer(old.id))
                return next.slice(-MAX_TOASTS)
            })
            startTimer(toast.id, toast.duration)
        },
        [startTimer, stopTimer],
    )

    const push = useCallback(
        ({ type = 'info', title, message, duration = TOAST_DURATION_MS, action, onOpen }) => {
            idRef.current += 1
            const toast = { id: idRef.current, type, title, message, action, onOpen, duration }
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
                    const variant = VARIANT_STYLES[toast.type] ?? VARIANT_STYLES.info
                    return (
                        <div
                            key={toast.id}
                            data-toast={toast.duration > 0 ? 'timed' : 'open'}
                            onMouseEnter={() => stopTimer(toast.id)}
                            onMouseLeave={() => startTimer(toast.id, toast.duration)}
                            onFocus={() => stopTimer(toast.id)}
                            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && startTimer(toast.id, toast.duration)}
                            className="fi-toast-in pointer-events-auto relative overflow-hidden rounded-2xl border border-fi-border bg-fi-surface p-4 dark:border-[#2B3244] dark:bg-[#171B26] pr-10 shadow-2xl"
                        >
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
                                            onClick={() => {
                                                dismiss(toast.id)
                                                toast.onOpen()
                                            }}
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
                                </div>
                            </div>
                            <button
                                type="button"
                                aria-label="Dismiss notification"
                                onClick={() => dismiss(toast.id)}
                                className="absolute right-2 top-2 z-10 rounded-md p-1 text-fi-muted transition-colors dark:text-[#8C909F] hover:bg-fi-strong/5 hover:text-fi-strong"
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

