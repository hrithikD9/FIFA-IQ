// @vitest-environment jsdom
import React, { useEffect } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeTour, openTour } from '../utils/tourGate'
import { ToastProvider } from './ToastContext'
import { useToast } from './useToast'

// jsdom has no Tailwind: these check the classes; the layout itself was checked in a browser.

let toast
const Grab = () => {
    const value = useToast()
    useEffect(() => {
        toast = value
    })
    return null
}

const host = () => document.querySelector('[aria-live="polite"]')
const titles = () => [...host().children].map((el) => el.textContent)

beforeEach(() => {
    vi.useFakeTimers()
    render(
        <ToastProvider>
            <Grab />
        </ToastProvider>,
    )
})

afterEach(() => {
    closeTour()
    cleanup()
    vi.useRealTimers()
})

describe('toast position', () => {
    it('is below the header and the notch on small screens, and bottom-right from sm up', () => {
        const classes = [...host().classList]
        expect(classes).toContain('top-[calc(5.5rem+env(safe-area-inset-top))]') // the header is 77px plus the notch
        expect(classes).toEqual(expect.arrayContaining(['sm:top-auto', 'sm:right-6', 'sm:bottom-6']))
        expect(classes.filter((c) => c.startsWith('bottom-'))).toEqual([])
    })
})

describe('stacked toasts', () => {
    // The page order is oldest first; the reversed column puts the newest on top on small screens.
    it('puts the newest on top on small screens and at the bottom from sm up', () => {
        act(() => ['one', 'two', 'three'].forEach((t) => toast.info(t)))
        expect(titles()).toEqual(['one', 'two', 'three'])
        expect(host().classList.contains('flex-col-reverse')).toBe(true)
        expect(host().classList.contains('sm:flex-col')).toBe(true)
    })

    it('keeps the newest 3', () => {
        act(() => ['one', 'two', 'three', 'four'].forEach((t) => toast.info(t)))
        expect(titles()).toEqual(['two', 'three', 'four'])
    })

    it('keeps that order for toasts held during a tour', () => {
        openTour()
        act(() => ['one', 'two', 'three', 'four'].forEach((t) => toast.info(t)))
        expect(titles()).toEqual([])
        act(() => closeTour())
        expect(titles()).toEqual(['two', 'three', 'four'])
    })
})
