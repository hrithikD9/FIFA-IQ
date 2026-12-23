import React, { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../../context/useAuth'
import { isTourSeen, keepOnScreen, markTourSeen, skipAllTours, tourBlocker, tourSteps } from '../../utils/tour'
import { closeTour, openTour } from '../../utils/tourGate'
import { loadOptional } from '../../utils/recovery'

const START_DELAY_MS = 600 // let the loaded sections lay out first
const RETRY_MS = 1000 // while something else is showing or loading

const reducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

// Tab and Shift+Tab cycle through the popover's buttons only.
const trapFocus = (event) => {
    if (event.key !== 'Tab') return
    const popover = document.querySelector('.driver-popover')
    if (!popover) return
    const items = [...popover.querySelectorAll('button:not([disabled]):not(.driver-popover-btn-disabled)')].filter(
        (b) => b.style.display !== 'none', // driver.js hides the buttons it isn't showing
    )
    if (!items.length) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const at = items.indexOf(document.activeElement)
    const next = event.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : at === -1 || at === items.length - 1 ? 0 : at + 1
    items[next].focus()
}

const linkButton = (text, onClick) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'fi-tour-skip'
    button.textContent = text
    button.addEventListener('click', onClick)
    return button
}

const Tour = ({ id, ready }) => {
    const { user, supabase } = useAuth()
    const started = useRef(false)
    const tour = useRef(null)
    const leaving = useRef(false)

    // Saving fires USER_UPDATED, which gives a new user object: `started` keeps the tour from
    // running again on this visit, and what was saved keeps it from running on the next.
    useEffect(() => {
        if (!ready || started.current || !user?.id || user.isAdmin || user.needsOnboarding) return undefined
        if (isTourSeen(user, id)) return undefined

        let timer
        let cancelled = false
        const run = (driver) => {
            started.current = true
            const steps = tourSteps(id)
            if (!steps.length) return
            const still = reducedMotion()
            let skipAll = false
            const instance = driver({
                steps,
                showProgress: true,
                progressText: '{{current}} / {{total}}',
                showButtons: ['next', 'previous'],
                nextBtnText: 'Next',
                prevBtnText: 'Back',
                doneBtnText: 'Finish',
                allowClose: true, // Esc
                allowKeyboardControl: true,
                overlayClickBehavior: 'none',
                disableActiveInteraction: true, // no leaving the page mid-tour
                focus: 'popover',
                animate: !still,
                smoothScroll: !still,
                stagePadding: 6,
                stageRadius: 14,
                popoverClass: 'fi-tour',
                onPopoverRender: (popover, { driver: d }) => {
                    popover.wrapper.setAttribute('aria-label', 'FIFA-IQ tour')
                    if (!d.isLastStep()) popover.footer.prepend(linkButton('Skip', () => d.destroy()))
                    if (d.isFirstStep()) {
                        const all = linkButton('Skip all tours', () => {
                            skipAll = true
                            d.destroy()
                        })
                        all.classList.add('fi-tour-skip-all')
                        popover.footer.append(all)
                    }
                },
                onPopoverPositioned: (popover) => keepOnScreen(popover.wrapper), // 8px from the screen edges
                onDestroyed: () => {
                    document.removeEventListener('keydown', trapFocus, true)
                    tour.current = null
                    if (skipAll) skipAllTours(supabase, user)
                    else if (!leaving.current) markTourSeen(supabase, user, id) // Finish, Skip or Esc
                    closeTour()
                },
            })
            tour.current = instance
            document.addEventListener('keydown', trapFocus, true)
            openTour()
            instance.drive()
        }
        const start = () => {
            if (tourBlocker()) {
                timer = setTimeout(start, RETRY_MS)
                return
            }
            // driver.js (~15 kB gzipped) loads only for the few visits that show a tour.
            loadOptional(() => import('driver.js')).then(
                (module) => {
                    if (cancelled || !module?.driver) return
                    if (tourBlocker()) timer = setTimeout(start, RETRY_MS) // opened while it loaded
                    else run(module.driver)
                },
                () => {}, // offline or missing: no tour this visit, and it isn't marked seen
            )
        }
        timer = setTimeout(start, START_DELAY_MS)
        return () => {
            cancelled = true
            clearTimeout(timer)
        }
    }, [id, ready, user, supabase])

    // Leaving the page closes the tour without marking it seen.
    useEffect(() => {
        leaving.current = false
        return () => {
            leaving.current = true
            tour.current?.destroy()
        }
    }, [])

    return null
}

/**
 * Shows a page's tour (utils/tours.js) once per user: after its data has loaded (`ready`),
 * when nothing else is open, and only if the user hasn't finished or skipped it before.
 * Another address on the same route (one team to the next) is a new visit: the open tour
 * closes. Not on links to a section (#settings), which would be scrolled away from.
 */
const PageTour = ({ id, ready }) => {
    const { pathname, search, hash } = useLocation()
    return hash ? null : <Tour key={pathname + search} id={id} ready={ready} />
}

export default PageTour
