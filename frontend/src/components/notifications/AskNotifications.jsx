import React, { useEffect, useRef, useState } from 'react'
import { useNotifications } from '../../context/useNotifications'
import { usePushDevice } from '../../context/usePushDevice'
import { isLookingForInvitation } from '../../utils/invitationGate'
import { askedInBox, mayAskInBox, pushSupport } from '../../utils/push'
import { findTarget, pageBlocker } from '../../utils/tour'
import { isTourOpen } from '../../utils/tourGate'
import AskBox from './AskBox'

const LOOK_MS = 500
const QUIET_LOOKS = 6 // 3 s with nothing loading or open: a page's tour, or an invitation, would be there by then
const READ_LOOKS = 10 // 5 s more after an error has appeared
const AGAIN_LOOKS = 60 // 30 s more after the server didn't answer
const NEW_VISIT_MS = 30 * 60_000 // so long in the background: coming back is a new visit

// Whose turn is over for this visit. Not per component: the shell is built again between the homepage and the other pages.
let over = null

// What the page showed by itself: after it, the box waits for the next visit.
const shownByPage = (notice) => Boolean(notice) || isTourOpen() || Boolean(document.querySelector('[data-toast] .fi-goal'))

// Something the person has opened (the bell, a menu, a dialog), a page that still loads, a toast to read, or a field that has the focus.
const busy = () => document.visibilityState !== 'visible' || isLookingForInvitation() || Boolean(pageBlocker())

/**
 * Asks a signed-in person to turn on notifications for this device, in a box (AskBox.jsx), shortly after they have opened the site. Only if they
 * are off here and can work, and never on top of anything else: it waits until that is closed. How often: utils/push.js.
 */
const AskNotifications = ({ user }) => {
    const { notice, community } = useNotifications()
    const device = usePushDevice()
    const [step, setStep] = useState(null) // 'ask' or 'browser' (its question is open); null: closed
    const [visit, setVisit] = useState(0)
    const latest = useRef(null)
    useEffect(() => {
        latest.current = { ...device, notice }
    })

    // On phones the site often stays in the background, and isn't loaded again when they come back.
    useEffect(() => {
        let since = document.visibilityState === 'visible' ? null : Date.now()
        const change = () => {
            if (document.visibilityState !== 'visible') {
                since = Date.now()
                return
            }
            if (since !== null && Date.now() - since >= NEW_VISIT_MS) {
                over = null
                setVisit((n) => n + 1)
            }
            since = null
        }
        document.addEventListener('visibilitychange', change)
        return () => document.removeEventListener('visibilitychange', change)
    }, [])

    useEffect(() => {
        if (over === user.id || pushSupport() !== 'ok' || !mayAskInBox(user.id)) return undefined
        let quiet = 0
        let error = null // an error that stays on the page holds the box up only while it is new
        let answer = null
        let asking = false
        let timer = null
        const end = () => {
            over = user.id
            clearInterval(timer)
        }
        const look = async () => {
            if (shownByPage(latest.current.notice)) return end()
            const before = error
            error = findTarget('[role="alert"]')
            if (error && error !== before) quiet = -READ_LOOKS
            quiet = !latest.current.settled || busy() ? Math.min(quiet, 0) : quiet + 1
            if (quiet < QUIET_LOOKS || asking) return undefined
            if (!answer) {
                asking = true
                answer = await latest.current.load()
                asking = false
                if (!answer) quiet = -AGAIN_LOOKS
                return answer && timer && look()
            }
            end()
            const open = answer.key && answer.on && answer.ask && latest.current.id === null
            // Again: it can have changed meanwhile, also in another tab.
            if (open && pushSupport() === 'ok' && mayAskInBox(user.id) && askedInBox(user.id)) setStep('ask')
            return undefined
        }
        timer = setInterval(look, LOOK_MS)
        return () => {
            clearInterval(timer)
            timer = null
        }
    }, [user.id, visit])

    const accept = async () => {
        if (window.Notification.permission === 'default') setStep('browser')
        await device.turnOnAndSay(() => setStep(null)) // allowed: the rest goes on without the box
        setStep(null)
    }

    return step && <AskBox step={step} club={user.favoriteClub} community={community} onAccept={accept} onClose={() => setStep(null)} />
}

export default AskNotifications
