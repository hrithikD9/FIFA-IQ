import { AlertTriangle, AtSign, Bell, CalendarClock, Goal, Heart, ListOrdered, Megaphone, MessagesSquare, RectangleVertical, Reply, Shield, Target, Timer, Trophy, UserRound } from 'lucide-react'
import { formatKickoff } from './football'

/** Notification kinds: label for settings, icon and tone for the list. */
export const KIND_META = {
    match_reminder: { label: 'Match reminders', hint: 'Upcoming matches and kick-offs', icon: CalendarClock, tone: 'text-fi-accent bg-fi-accent/10' },
    countdown: { label: 'Countdown to kick-off', hint: '1 hour and 15 minutes before a match of your favourite club, or one you chose “Notify me” for', icon: Timer, tone: 'text-fi-accent bg-fi-accent/10' },
    goal: { label: 'Goals and red cards', hint: 'In matches of your teams, and those you chose “Notify me” for', icon: Goal, tone: 'text-fi-win bg-fi-win/10' },
    result: { label: 'Results', hint: 'Full-time scores', icon: Trophy, tone: 'text-fi-win bg-fi-win/10' },
    schedule_change: { label: 'Schedule changes', hint: 'Postponed or cancelled matches', icon: AlertTriangle, tone: 'text-fi-draw bg-fi-draw/10' },
    standings: { label: 'League positions', hint: 'When a club you follow moves up or down', icon: ListOrdered, tone: 'text-fi-momentum bg-fi-momentum/10' },
    player: { label: 'Player goals & assists', hint: 'From the league scorer tables', icon: UserRound, tone: 'text-fi-opp bg-fi-opp/10' },
    prediction: { label: 'Prediction results', hint: 'When a prediction you saved is graded', icon: Target, tone: 'text-fi-accent-light bg-fi-accent/10' },
    comment_like: { label: 'Likes on my comments', hint: 'When someone likes your comment', icon: Heart, tone: 'text-fi-live bg-fi-live/10' },
    comment_reply: { label: 'Replies to my comments', hint: 'When someone replies to your comment', icon: Reply, tone: 'text-fi-accent bg-fi-accent/10' },
    account: { label: 'Your account', hint: '', icon: Shield, tone: 'text-fi-accent bg-fi-accent/10' },
    announcement: { label: 'Announcement', hint: '', icon: Megaphone, tone: 'text-[#11152A] bg-amber-400' },
    community_invite: { label: 'Community', hint: '', icon: MessagesSquare, tone: 'text-fi-accent bg-fi-accent/10' },
    community_match_invite: { label: 'Match rooms in Community', hint: 'An invitation when there is a chat room for a match of your favourite club', icon: MessagesSquare, tone: 'text-fi-accent bg-fi-accent/10' },
    community_mention: { label: 'Mentions in Community', hint: 'When someone mentions you in a message', icon: AtSign, tone: 'text-fi-accent bg-fi-accent/10' },
    community_talking: { label: 'People are talking in Community', hint: 'At most every 15 minutes, when others have written in General or your club rooms in the last 24 hours', icon: MessagesSquare, tone: 'text-fi-accent bg-fi-accent/10' },
    community_hello: { label: 'Say hello in Community', hint: 'At most once a day, when 3 or more others are online in one of your club rooms', icon: MessagesSquare, tone: 'text-fi-accent bg-fi-accent/10' },
    system: { label: 'FIFA-IQ', hint: '', icon: Bell, tone: 'text-fi-text bg-fi-strong/[0.06]' },
}

export const PREF_KINDS = ['match_reminder', 'countdown', 'goal', 'result', 'schedule_change', 'standings', 'player', 'prediction', 'comment_like', 'comment_reply']

export const kindMeta = (kind) => KIND_META[kind] ?? KIND_META.system

/** A red card is of kind "goal", so that the same people get it. In the lists it has the colour of the picture. */
const RED_CARD = { icon: RectangleVertical, tone: 'text-[#E02B33] bg-[#E02B33]/10 [&_svg]:fill-current' }
const isRedCard = (n) => n.kind === 'goal' && n.data?.card === 'red'
export const rowMeta = (n) => (isRedCard(n) ? RED_CARD : kindMeta(n.kind))

/** A pop-up, not a notification (CommunityPrompts.jsx). */
export const HELLO = 'community_hello'

export const MENTION = 'community_mention'

/** An invitation to a match room. Its `data`: { room_id, kickoff, home, away }, and the answer. */
export const MATCH_INVITE = 'community_match_invite'

/** The switches that are only for people who can see Community. */
export const COMMUNITY_PREFS = [MATCH_INVITE, MENTION, 'community_talking', HELLO]

export const INVITE = 'community_invite'

/** An invitation to a club's or a match room that isn't answered yet. It opens in its own box (InviteBox.jsx, MatchInviteBox.jsx); an answered one leads to its link. */
export const isOpenInvite = (n) => (n.kind === INVITE || n.kind === MATCH_INVITE) && !n.data?.answer

/** Whether both are the same invitation. What the page asks by itself has no id. */
export const isSameInvite = (a, b) => a.kind === b.kind && (a.kind === INVITE ? a.data?.club_id === b.data?.club_id : a.kind === MATCH_INVITE && a.data?.room_id === b.data?.room_id)

/** Notices open in a box (NoticeBox.jsx) instead of leading to a page. They are always on: no switch in the settings. */
export const isNotice = (n) => n.kind === 'account' || n.kind === 'announcement' || isOpenInvite(n)

/** What a toast or a browser pop-up says under the title. A countdown adds the kick-off, in this person's own time. */
export const rowText = (n) => {
    if (n.kind === 'countdown' && n.data?.kickoff) return [n.body, `kick-off ${formatKickoff(n.data.kickoff)}`].filter(Boolean).join(' · ')
    return n.body || undefined
}

/** What the goal card or the red card shows, or null: then it is an ordinary toast. The score is [2, 1] for a goal and { home: 2, away: 1 } for a red card. */
export const cardOf = (n) => {
    if (n.kind !== 'goal' || !n.data?.home?.name || !n.data?.away?.name) return null
    if (isRedCard(n)) return n.data.player && n.data.score && ['home', 'away'].includes(n.data.side) ? n.data : null
    return n.data.score?.length === 2 ? n.data : null
}

const BRIEF = 120

/** The start of a long message, for a toast. */
export const brief = (text) => {
    const chars = [...text] // whole characters, so an emoji isn't cut in half
    return chars.length > BRIEF ? `${chars.slice(0, BRIEF).join('').trimEnd()}…` : text
}

const BROWSER_KEY = 'fi-browser-notifications'

export const browserSupport = () => (typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported')

export const browserPopupsWanted = () => {
    try {
        return window.localStorage.getItem(BROWSER_KEY) === 'on'
    } catch {
        return false
    }
}

export const setBrowserPopupsWanted = (on) => {
    try {
        window.localStorage.setItem(BROWSER_KEY, on ? 'on' : 'off')
    } catch {
        // storage blocked: the choice lasts for this page only
    }
}

// In-app pop-ups (toasts) for new notifications and live scores, per browser. On unless turned off.
export const TOAST_MS = 6_000 // how long one stays up
const TOASTS_KEY = 'fi-toast-notifications'

export const toastsWanted = () => {
    try {
        return window.localStorage.getItem(TOASTS_KEY) !== 'off'
    } catch {
        return true
    }
}

export const setToastsWanted = (on) => {
    try {
        window.localStorage.setItem(TOASTS_KEY, on ? 'on' : 'off')
    } catch {
        // storage blocked: the choice lasts for this page only
    }
}
