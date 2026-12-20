/*
 * The dashboard tour: its steps, and whether a user has already seen it.
 *
 * "Seen" is stored in two places: user_metadata.onboarding_tour_done (follows the account
 * to other devices) and a localStorage key per user id (works even if saving to Supabase
 * fails, or before the updated user comes back).
 */

export const TOUR_FLAG = 'onboarding_tour_done'

const storageKey = (userId) => `fi-tour-done:${userId}`

const doneHere = (userId) => {
    try {
        return window.localStorage.getItem(storageKey(userId)) === '1'
    } catch {
        return false
    }
}

/** True once the user has finished or skipped the tour (on any device, or in this browser). */
export const isTourDone = (user) => Boolean(user?.id && (user.user_metadata?.[TOUR_FLAG] === true || doneHere(user.id)))

export const rememberTourDone = (userId) => {
    try {
        window.localStorage.setItem(storageKey(userId), '1')
    } catch {
        // Private mode: the Supabase flag still records it.
    }
}

/**
 * The steps, in order. `target` is a CSS selector (none = a centred step); a step whose
 * target isn't on the page is left out. `unless`: leave the step out when that selector
 * is on the page (the menu step stands in for the sidebar links on small screens).
 */
export const TOUR_STEPS = [
    {
        id: 'welcome',
        title: 'Welcome to FIFA-IQ',
        text: 'Here’s a quick look at the main features. It takes under a minute.',
    },
    {
        id: 'fixtures',
        target: '[data-tour="fixtures"]',
        title: 'Fixtures and live scores',
        text: 'The next 7 days of matches from your club’s league, the Champions League and international football. Live Scores, in the menu, shows matches in play.',
    },
    {
        id: 'club',
        target: '[data-tour="club"]',
        title: 'Your club',
        text: 'Your club’s recent form, next match and latest result. Team page opens the full club page, shown in the club’s colours when we have them.',
    },
    {
        id: 'ask-club',
        target: '[data-tour="club-page"]',
        title: 'Ask the club',
        text: 'On the team page, Ask the club answers questions about the club’s history from its Wikipedia article, in English or Bangla.',
    },
    {
        id: 'ask-match',
        target: '[data-tour="results"]',
        title: 'Ask the match',
        text: 'Open any finished match’s scorecard and use Ask the match to ask questions about the game.',
    },
    {
        id: 'predict',
        target: '[data-tour="predict"]',
        title: 'Predict a match',
        text: 'Pick two national teams to see the model’s chances of a home win, a draw and an away win. Predictions you save appear on this dashboard.',
    },
    {
        id: 'league',
        target: '[data-tour="nav-league"]',
        title: 'Fan vs AI League',
        text: 'Pick results before kick-off and see where you rank on the leaderboard against other fans and the FIFA-IQ model.',
    },
    {
        id: 'menu',
        target: '[data-tour="menu"]',
        unless: '[data-tour="nav-league"]',
        title: 'The menu',
        text: 'Fan vs AI League, Legends, Live Scores and every other page are in this menu.',
    },
    {
        id: 'legends',
        target: '[data-tour="nav-legends"]',
        title: 'Legends',
        text: 'Profiles of Lionel Messi and more than a hundred other legends of the men’s game.',
    },
    {
        id: 'notifications',
        target: '[data-tour="notifications"]',
        title: 'Notifications',
        text: 'Alerts about the clubs, national teams and players you follow: match reminders, results, goals and more.',
    },
    {
        id: 'profile',
        target: '[data-tour="account"]',
        title: 'Your profile',
        text: 'Change your club, national team, theme and notification settings.',
    },
    {
        id: 'finish',
        title: 'You’re all set',
        text: 'You can replay this tour from your profile.',
    },
]

// Hidden copies (the closed mobile drawer is inert and aria-hidden) don't count.
const usable = (el) => !el.closest('[inert], [aria-hidden="true"]')

export const findTarget = (selector, root = document) => [...root.querySelectorAll(selector)].find(usable) ?? null

/** The steps for what is on the page now, in driver.js's shape. */
export const tourSteps = (root = document, steps = TOUR_STEPS) =>
    steps
        .filter((s) => !s.unless || !findTarget(s.unless, root))
        .map((s) => ({ step: s, element: s.target ? findTarget(s.target, root) : null }))
        .filter(({ step, element }) => !step.target || element)
        .map(({ step, element }) => ({
            ...(element ? { element } : {}),
            popover: { title: step.title, description: step.text },
        }))

/** Something the tour mustn't cover: an open dialog or menu, or an error message. */
export const blockingElement = (root = document) =>
    findTarget('[role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="alert"]', root)

export const SCREEN_MARGIN = 8

/**
 * Nudge a positioned popover so it keeps SCREEN_MARGIN px from every screen edge. driver.js
 * places it flush with the edge when it lines up with a button near the side (the bell,
 * the account menu); `translate` leaves driver.js's own `inset` values alone.
 */
export const keepOnScreen = (el) => {
    el.style.translate = ''
    const r = el.getBoundingClientRect()
    const { clientWidth: w, clientHeight: h } = document.documentElement
    const shift = (start, end, size) => {
        if (end > size - SCREEN_MARGIN) return Math.max(size - SCREEN_MARGIN - end, SCREEN_MARGIN - start)
        if (start < SCREEN_MARGIN) return SCREEN_MARGIN - start
        return 0
    }
    const dx = shift(r.left, r.right, w)
    const dy = shift(r.top, r.bottom, h)
    if (dx || dy) el.style.translate = `${dx}px ${dy}px`
}
