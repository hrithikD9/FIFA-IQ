import React, { useEffect, useRef, useState } from 'react'
import { useNotifications } from '../../context/useNotifications'
import { usePushDevice } from '../../context/usePushDevice'
import { isLookingForInvitation } from '../../utils/invitationGate'
import { askedInBox, mayAskInBox, pushSupport } from '../../utils/push'
import { findTarget, tourBlocker } from '../../utils/tour'
import { isTourOpen } from '../../utils/tourGate'
import AskBox from './AskBox'

const LOOK_MS = 500
const QUIET_LOOKS = 6 // 3 s with nothing loading or open: a page's tour, or an invitation, would be there by then

// Whose turn is over until the next page load. Not per component: the shell is built again between the homepage and the other pages.
let over = null

const anotherBox = () => isTourOpen() || Boolean(findTarget('[role="dialog"], [role="alertdialog"], [aria-modal="true"]') ?? document.querySelector('[data-toast] .fi-goal'))

// A page that still loads, a toast to read, or a field that has the focus.
const busy = () => document.visibilityState !== 'visible' || isLookingForInvitation() || Boolean(tourBlocker())

/**
 * Asks a signed-in person to turn on notifications for this device, in a box (AskBox.jsx), shortly after the first page has loaded. Only if they
 * are off here and can work, and never on top of or after another box: then it waits for the next page load. How often: utils/push.js.
 */
const AskNotifications = ({ user }) => {
    const { notice, community } = useNotifications()
    const device = usePushDevice()
    const [step, setStep] = useState(null) // 'ask', 'browser' (its question is open) or 'working'; null: closed
    const latest = useRef(null)
    useEffect(() => {
        latest.current = { ...device, notice }
    })

    useEffect(() => {
        if (over === user.id || pushSupport() !== 'ok' || !mayAskInBox(user.id)) return undefined
        let quiet = 0
        let gone = false
        const timer = setInterval(async () => {
            const { settled, id, info, load } = latest.current
            if (latest.current.notice || anotherBox()) {
                over = user.id
                clearInterval(timer)
                return
            }
            quiet = !settled || busy() ? 0 : quiet + 1
            if (quiet < QUIET_LOOKS) return
            clearInterval(timer)
            const answer = id === null ? (info ?? (await load())) : null
            if (gone) return
            over = user.id
            if (!answer?.key || !answer.on || !answer.ask || latest.current.id !== null || latest.current.notice || anotherBox() || busy()) return
            // Again: it can have changed meanwhile, also in another tab.
            if (pushSupport() === 'ok' && mayAskInBox(user.id) && askedInBox(user.id)) setStep('ask')
        }, LOOK_MS)
        return () => {
            gone = true
            clearInterval(timer)
        }
    }, [user.id])

    const accept = async () => {
        setStep(window.Notification.permission === 'default' ? 'browser' : 'working')
        await device.turnOnAndSay(() => setStep((now) => now && 'working')) // closed meanwhile: it goes on without the box
        setStep(null)
    }

    return step && <AskBox step={step} club={user.favoriteClub} community={community} onAccept={accept} onClose={() => setStep(null)} />
}

export default AskNotifications
