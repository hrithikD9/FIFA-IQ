import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/useAuth'
import { TOUR_FLAG, blockingElement, isTourDone, keepOnScreen, rememberTourDone, tourSteps } from '../../utils/tour'

const START_DELAY_MS = 600 // let the loaded sections lay out first
const RETRY_MS = 1000 // while a dialog, menu or error is showing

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

/**
 * Starts the dashboard tour once per user: after the dashboard has loaded (`ready`), when
 * nothing else is open, and only if the user hasn't finished or skipped it before, unless
 * they came from "Replay tour" (navigation state { tour: 'replay' }). Renders nothing.
 */
const DashboardTour = ({ ready }) => {
    const { user, supabase } = useAuth()
    const location = useLocation()
    const navigate = useNavigate()
    const [replay] = useState(() => location.state?.tour === 'replay')
    const started = useRef(false)
    const tour = useRef(null)
    const leaving = useRef(false)

    // Saving the flag fires USER_UPDATED, which gives a new user object: `started` keeps the
    // tour from running again on this visit, and the flag keeps it from running on the next.
    useEffect(() => {
        if (!ready || started.current || !user?.id || user.isAdmin || user.needsOnboarding) return undefined
        if (!replay && isTourDone(user)) return undefined
        const userId = user.id
        const savedOnAccount = user.user_metadata?.[TOUR_FLAG] === true

        const markDone = () => {
            rememberTourDone(userId)
            if (savedOnAccount) return
            // Best effort: the localStorage flag already covers this browser, so a failure is silent.
            Promise.resolve()
                .then(() => supabase?.auth?.updateUser({ data: { [TOUR_FLAG]: true } }))
                .catch(() => {})
        }

        let timer
        const start = () => {
            if (blockingElement()) {
                timer = setTimeout(start, RETRY_MS)
                return
            }
            started.current = true
            if (replay) navigate('/dashboard', { replace: true, state: {} }) // a reload doesn't replay it
            // driver.js (~15 kB gzipped) loads only for the few visits that show the tour.
            import('driver.js').then(({ driver }) => {
                const steps = tourSteps()
                if (leaving.current || !steps.length) return
                const still = reducedMotion()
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
                        if (d.isLastStep()) return
                        const skip = document.createElement('button')
                        skip.type = 'button'
                        skip.className = 'fi-tour-skip'
                        skip.textContent = 'Skip'
                        skip.addEventListener('click', () => d.destroy())
                        popover.footer.prepend(skip)
                    },
                    onPopoverPositioned: (popover) => keepOnScreen(popover.wrapper), // 8px from the screen edges
                    onDestroyed: () => {
                        document.removeEventListener('keydown', trapFocus, true)
                        tour.current = null
                        if (!leaving.current) markDone() // Finish, Skip or Esc
                    },
                })
                tour.current = instance
                document.addEventListener('keydown', trapFocus, true)
                instance.drive()
            }, () => {}) // offline: no tour this visit
        }
        timer = setTimeout(start, START_DELAY_MS)
        return () => clearTimeout(timer)
    }, [ready, user, replay, supabase, navigate])

    // Leaving the dashboard closes the tour without marking it done.
    useEffect(() => {
        leaving.current = false
        return () => {
            leaving.current = true
            tour.current?.destroy()
        }
    }, [])

    return null
}

export default DashboardTour
