import { isLookingForInvitation } from './invitationGate'
import { pageBlocker } from './tour'
import { isTourOpen } from './tourGate'

/*
 * When a box may ask something by itself, and whose turn it is: the box about notifications (AskNotifications.jsx) goes first, then the question
 * about the weekly email (AskWeeklyEmail.jsx), and never two boxes in one visit.
 */

export const LOOK_MS = 500
export const QUIET_LOOKS = 6 // 3 s with nothing loading or open: a page's tour, or an invitation, would be there by then
export const AGAIN_LOOKS = 60 // 30 s more after the server didn't answer

// What the page showed by itself: after it, a box waits for the next visit.
export const shownByPage = (notice) => Boolean(notice) || isTourOpen() || Boolean(document.querySelector('[data-toast] :is(.fi-goal, .fi-red-card)'))

// Something the person has opened (the bell, a menu, a dialog), a page that still loads, a toast to read, or a field that has the focus.
export const busy = () => document.visibilityState !== 'visible' || isLookingForInvitation() || Boolean(pageBlocker())

// The second turn in this visit. null: the first isn't over; 'free'; 'used': something was shown, or there is nothing to ask.
let second = { user: null, state: null }

export const secondTurn = (user) => (second.user === user ? second.state : null)

export const setSecondTurn = (user, state) => {
    second = { user, state }
}

/** The first turn is over. `shown`: something was on the page, so that was enough for this visit. */
export const endFirstTurn = (user, shown) => {
    if (shown) setSecondTurn(user, 'used')
    else if (secondTurn(user) === null) setSecondTurn(user, 'free')
}
