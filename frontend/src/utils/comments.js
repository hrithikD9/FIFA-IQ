import { NAME_LIMITS, nameError, squash } from './profile'

export const COMMENT_MAX = 500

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

/** What to show when a request failed: the server's own message when there is one. */
export const commentError = (error) => {
    if (error?.status == null) return 'We couldn’t reach the server. Check your connection and try again.'
    return typeof error.body?.detail === 'string' ? error.body.detail : 'Something went wrong. Please try again.'
}
