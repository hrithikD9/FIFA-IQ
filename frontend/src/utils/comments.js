import { NAME_LIMITS, nameError, squash } from './profile'

export const COMMENT_MAX = 500

/** For the buttons on comments: smaller than the page's; `!` because these replace the shared button's own sizes. */
export const SMALL_BUTTON = 'min-h-8! rounded-lg! px-3! text-xs!'

/** "Mute" and "Unmute": the colours of "Delete my account" and of the green messages; `!` as above. */
export const DANGER_BUTTON = 'border-fi-loss/60! bg-fi-loss/10! text-fi-loss! hover:bg-fi-loss/20!'
export const SUCCESS_BUTTON = 'border-fi-win/60! bg-fi-win/10! text-fi-win! hover:bg-fi-win/20!'

export const repliesText = (n) => `${n} ${n === 1 ? 'reply' : 'replies'}`

/** "comment and its 2 replies", as in "Delete this ...?": replies are deleted with their comment. */
export const withReplies = ({ parent_id, reply_count }) =>
    parent_id ? 'reply' : `comment${reply_count ? ` and its ${repliesText(reply_count)}` : ''}`

/** Characters as the server counts them: without the spaces around the text, an emoji as one. */
export const commentLength = (text) => [...text.trim()].length

/** The name shown on the user's comments: their profile name, or a neutral one (never the email). */
export const commenterName = (user) => {
    const name = typeof user.fullName === 'string' ? squash(user.fullName) : ''
    return nameError(name, NAME_LIMITS, 'Name') ? `Fan ${user.id.slice(0, 4)}` : name
}

/** The fan tag: { label, tone } for a Pill, in the colours the page uses for the home and away side. */
export const fanTag = (match, teamId) => {
    const side = teamId == null ? null : ['home', 'away'].find((s) => match[`${s}_team`]?.id === teamId)
    if (!side) return { label: 'Neutral fan', tone: 'neutral' }
    const team = match[`${side}_team`]
    return { label: `${team.short_name ?? team.name} fan`, tone: side === 'home' ? 'accent' : 'opp' }
}

/** "bn" for text with Bangla letters, so it gets the Bangla font and the right voice in screen readers. */
export const textLang = (text) => (/[\u0980-\u09FF]/.test(text) ? 'bn' : undefined)

/**
 * Sorts the most liked first, the newer first when level (as the server ranks them).
 * A like still on its way to the server (`likes_before`) doesn't move a comment yet.
 */
export const byLikes = (a, b) => (b.likes_before ?? b.like_count) - (a.likes_before ?? a.like_count) || b.id - a.id

/** The two most liked of these comments. */
export const topComments = (comments) => [...new Map(comments.map((c) => [c.id, c])).values()].sort(byLikes).slice(0, 2)

// The strip's height on matches that had comments when last opened in this browser, so its space
// can be held while they load. For other matches nothing is held: most have no comments.
const STRIP_KEY = 'fi-top-comments'

const stripHeights = () => {
    try {
        return new Map(JSON.parse(window.localStorage.getItem(STRIP_KEY) ?? '[]'))
    } catch {
        return new Map()
    }
}

export const stripHeight = (matchId) => stripHeights().get(matchId) ?? 0

/** `height` 0 forgets the match. Keeps the last 100. */
export const rememberStripHeight = (matchId, height) => {
    const heights = stripHeights()
    if ((heights.get(matchId) ?? 0) === height) return
    heights.delete(matchId)
    if (height) heights.set(matchId, height)
    try {
        window.localStorage.setItem(STRIP_KEY, JSON.stringify([...heights].slice(-100)))
    } catch {
        // storage blocked: the strip just opens when the comments arrive
    }
}

/** How long a mute can last. */
export const MUTE_LENGTHS = [
    { hours: 1, label: '1 hour' },
    { hours: 24, label: '24 hours' },
    { hours: 168, label: '7 days' },
]

/** About how long until `until`, as "3 hours"; null once it is over, or without one. */
export const timeLeft = (until, now) => {
    const left = until ? Date.parse(until) - now : 0
    if (left <= 0) return null
    const minutes = Math.max(1, Math.round(left / 60_000))
    const [n, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 48 * 60 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / (24 * 60)), 'day']
    return `${n} ${unit}${n === 1 ? '' : 's'}`
}

/**
 * What a muted person sees until `until`; null when they aren't muted (any more).
 * The same words as refuse_muted in backend/app/services/moderation.py.
 */
export const mutedText = (until, now) => {
    const left = timeLeft(until, now)
    return left && `A moderator has paused your commenting. You can post again in about ${left}.`
}

/** What to show when a request failed: the server's own message when there is one. */
export const commentError = (error) => {
    if (error?.status == null) return 'We couldn’t reach the server. Check your connection and try again.'
    return typeof error.body?.detail === 'string' ? error.body.detail : 'Something went wrong. Please try again.'
}
