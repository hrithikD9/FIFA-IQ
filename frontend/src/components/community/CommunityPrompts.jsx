import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/useAuth'
import { useNotifications } from '../../context/useNotifications'
import { fetchInvitation, fetchUnread } from '../../services/communityApi'
import { updateNotificationPrefs } from '../../services/notificationsApi'
import { HELLO, INVITE, MATCH_INVITE } from '../../utils/notifications'
import { tourBlocker } from '../../utils/tour'
import { isTourOpen } from '../../utils/tourGate'
import { setLookingForInvitation } from '../../utils/invitationGate'
import { forgetUnread, mayAskAgain, setUnread, wayToUnread } from '../../utils/unread'
import { useToast } from '../useToast'

const LOOK_MS = 1000
const HELLO_FRESH_MS = 120_000 // as long as someone counts as online
const SHOWN_MS = 10_000
const TALKING_EVERY_MS = 15 * 60_000

// Per page load, not per component: the shell is built again between the homepage and the other pages.
let asked = {}
let waiting = null // the server's answer, until it was shown
let talkingAt = -Infinity // when it was last asked where people are talking

// Another box, a tour, an error or a toast to read, a page that still loads, or a field that has the focus.
const busy = () => document.visibilityState !== 'visible' || isTourOpen() || Boolean(tourBlocker())

const onCommunityPage = () => window.location.pathname.startsWith('/community')

/** "General", "General and Barça", "General, Barça and 1 more". */
const listed = (names) => (names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and '))

/**
 * Only for people who can see Community. Asks the server once per page load, and again after the user picked another favourite club, whether
 * to show the invitation to their club's room, the one to the room of their club's match, "people are talking" or "say hello". It shows them in
 * this order, one at a time, when nothing else is going on.
 *
 * Every answer has the number of unread messages for the floating button. While the page stays open it asks for that again when someone
 * returns to the tab, at most once a minute, and every 15 minutes together with where people are talking. Never in Community itself.
 */
const CommunityPrompts = () => {
    const { user } = useAuth()
    const { openNotice, toasts, chime, setPrefs } = useNotifications()
    const toast = useToast()
    const navigate = useNavigate()
    const inCommunity = useLocation().pathname.startsWith('/community')
    const userId = user?.id
    const clubId = user?.favoriteClub?.id ?? null

    useEffect(() => {
        if (asked.userId === userId && asked.clubId === clubId) return
        const now = { userId, clubId }
        const picked = asked.userId === userId
        asked = now
        waiting = null
        if (!picked) forgetUnread()
        talkingAt = Date.now()
        setLookingForInvitation(true)
        fetchInvitation(clubId, picked, toasts.enabled && !onCommunityPage()).then(
            (answer) => {
                if (asked !== now) return
                setLookingForInvitation(false)
                waiting = { ...answer, at: Date.now() }
                if (!onCommunityPage()) setUnread(answer) // there the list of rooms says it
            },
            () => asked === now && setLookingForInvitation(false), // the next page load asks again
        )
    }, [userId, clubId, toasts.enabled])

    useEffect(() => {
        if (!inCommunity) return undefined
        return () => {
            talkingAt = Date.now() // they have just been there
        }
    }, [inCommunity])

    useEffect(() => {
        if (inCommunity) return undefined
        const ask = (returned) => {
            const due = Date.now() - talkingAt >= TALKING_EVERY_MS
            if (document.visibilityState !== 'visible' || !(due || returned)) return
            if (!mayAskAgain() && !due) return
            if (due) talkingAt = Date.now()
            const now = asked
            fetchUnread(due && toasts.enabled).then(
                ({ talking, ...unread }) => {
                    if (asked !== now) return
                    if (!onCommunityPage()) setUnread(unread)
                    if (talking?.length) waiting = { ...waiting, talking }
                },
                () => {}, // the old number stays
            )
        }
        const returned = () => ask(true)
        const timer = setInterval(ask, LOOK_MS)
        document.addEventListener('visibilitychange', returned)
        return () => {
            clearInterval(timer)
            document.removeEventListener('visibilitychange', returned)
        }
    }, [inCommunity, toasts.enabled])

    useEffect(() => {
        const noMore = async () => {
            try {
                setPrefs((await updateNotificationPrefs({ [HELLO]: false })).prefs)
                toast.success('You won’t see this again', 'You can turn it back on in the notification settings.')
            } catch {
                toast.error('Couldn’t save', 'Please turn it off in the notification settings.')
            }
        }
        const look = () => {
            if (!waiting || busy()) return
            const { invitation, match_invitation: match, talking, hello, at } = waiting
            waiting = invitation ? { match_invitation: match, talking } : match ? { talking } : null // what comes after this one
            if (invitation) {
                openNotice({ kind: INVITE, title: '', data: { club_id: invitation.club.id }, read_at: 'now', invitation })
            } else if (match) {
                const { name, ...data } = match
                if (window.location.pathname !== `/community/${data.room_id}`) openNotice({ kind: MATCH_INVITE, title: name, data, read_at: 'now' })
            } else if (!toasts.enabled || inCommunity) {
                return
            } else if (talking?.length) {
                const { to, state } = wayToUnread(talking.length === 1 ? talking[0].room_id : null)
                toast.push({ title: `People are talking in ${listed(talking.map((r) => r.name))}`, duration: SHOWN_MS, onOpen: () => navigate(to, { state }) })
                chime('message')
            } else if (hello && Date.now() - at < HELLO_FRESH_MS) {
                toast.push({
                    title: `${hello.others} others are online in ${hello.name}`,
                    message: 'Say hello in your club room.',
                    duration: SHOWN_MS,
                    action: { label: 'Say hello', onClick: () => navigate(`/community/${hello.room_id}`) },
                    quietAction: { label: 'Don’t show again', onClick: noMore },
                })
            }
        }
        const timer = setInterval(look, LOOK_MS)
        return () => clearInterval(timer)
    }, [openNotice, toasts.enabled, chime, setPrefs, toast, navigate, inCommunity])

    return null
}

export default CommunityPrompts
