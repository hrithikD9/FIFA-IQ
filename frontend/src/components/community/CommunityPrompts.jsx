import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/useAuth'
import { useNotifications } from '../../context/useNotifications'
import { fetchInvitation } from '../../services/communityApi'
import { updateNotificationPrefs } from '../../services/notificationsApi'
import { INVITE, HELLO } from '../../utils/notifications'
import { tourBlocker } from '../../utils/tour'
import { isTourOpen } from '../../utils/tourGate'
import { forgetUnread, setUnread } from '../../utils/unread'
import { useToast } from '../useToast'

const LOOK_MS = 1000
const HELLO_FRESH_MS = 120_000 // as long as someone counts as online
const HELLO_SHOWN_MS = 10_000

// Per page load, not per component: the shell is built again between the homepage and the other pages.
let asked = {}
let waiting = null // the server's answer, until it was shown

// Another box, a tour, an error or a toast to read, a page that still loads, or a field that has the focus.
const busy = () => document.visibilityState !== 'visible' || isTourOpen() || Boolean(tourBlocker())

/**
 * Only for people who can see Community. Asks the server once per page load, and again after the user picked another favourite club,
 * whether to show the invitation to their club's room or "say hello", and shows it when nothing else is going on. The answer also has the
 * number of unread messages for the floating button.
 */
const CommunityPrompts = () => {
    const { user } = useAuth()
    const { openNotice, toasts, setPrefs } = useNotifications()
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
        fetchInvitation(clubId, picked).then(
            (answer) => {
                if (asked !== now) return
                waiting = { ...answer, at: Date.now() }
                if (!window.location.pathname.startsWith('/community')) setUnread(answer.unread ?? 0) // there the list of rooms says it
            },
            () => {}, // the next page load asks again
        )
    }, [userId, clubId])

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
            const { invitation, hello, at } = waiting
            waiting = null
            if (invitation) {
                openNotice({ kind: INVITE, title: '', data: { club_id: invitation.club.id }, read_at: 'now', invitation })
            } else if (hello && toasts.enabled && !inCommunity && Date.now() - at < HELLO_FRESH_MS) {
                toast.push({
                    title: `${hello.others} others are online in ${hello.name}`,
                    message: 'Say hello in your club room.',
                    duration: HELLO_SHOWN_MS,
                    action: { label: 'Say hello', onClick: () => navigate(`/community/${hello.room_id}`) },
                    quietAction: { label: 'Don’t show again', onClick: noMore },
                })
            }
        }
        const timer = setInterval(look, LOOK_MS)
        return () => clearInterval(timer)
    }, [openNotice, toasts.enabled, setPrefs, toast, navigate, inCommunity])

    return null
}

export default CommunityPrompts
