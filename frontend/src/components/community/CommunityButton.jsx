import React, { useEffect, useRef, useState } from 'react'
import { MessagesSquare } from 'lucide-react'
import { Link } from 'react-router-dom'
import { fetchUnread } from '../../services/communityApi'
import { isClearSpot } from '../../utils/clearSpot'
import { FIELDS } from '../../utils/tour'
import { mayAskAgain, setUnread, spokenCount, useUnread, wayToUnread } from '../../utils/unread'
import UnreadBadge from './UnreadBadge'

const LOOK_MS = 500 // pages also change without scrolling
const STILL_MS = 200
const PLACES = [0, 12, 24, 36, 48, 60, 72, 84, 96] // px above its corner

/**
 * The small floating button that opens Community: the room with the unread messages, or the list if they are in several. It may float over text and pictures, but gives way to what people tap or type in, to
 * toasts and to open boxes: it moves up a little, or goes away if that doesn't help. It also goes away while the page scrolls down and
 * while someone types. The shell leaves room for it at the end of each page.
 *
 * Its number of unread messages comes with the page (CommunityPrompts.jsx). It asks again only when someone returns to the tab, at most
 * once a minute.
 */
const CommunityButton = () => {
    const corner = useRef(null)
    const [place, setPlace] = useState(null) // one of PLACES, or null: hidden

    useEffect(() => {
        let now = null
        let still = null
        const scrolled = () => Math.min(Math.max(window.scrollY, 0), document.documentElement.scrollHeight - window.innerHeight) // phones bounce at the ends
        let from = scrolled()

        const put = (next) => {
            now = next
            setPlace(next)
        }
        const hasFocus = () => corner.current.contains(document.activeElement)
        // `stay`: it doesn't move while the place it has is fine.
        const look = (stay) => {
            if (hasFocus()) return put(now ?? 0)
            if (document.activeElement?.matches(FIELDS)) return put(null)
            const places = stay && now !== null ? [now, ...PLACES] : PLACES
            put(places.find((up) => isClearSpot(corner.current, up)) ?? null)
        }
        const settle = () => {
            clearTimeout(still)
            still = setTimeout(() => {
                still = null
                look(false)
            }, STILL_MS)
        }
        const scroll = () => {
            const to = scrolled()
            if (to > from && !hasFocus()) put(null)
            else if (to < from && now === null) look(false)
            from = to
            settle()
        }
        const focus = () => look(true)

        settle()
        const timer = setInterval(() => still === null && look(true), LOOK_MS)
        window.addEventListener('scroll', scroll, { passive: true })
        window.addEventListener('resize', settle)
        document.addEventListener('focusin', focus)
        return () => {
            clearTimeout(still)
            clearInterval(timer)
            window.removeEventListener('scroll', scroll)
            window.removeEventListener('resize', settle)
            document.removeEventListener('focusin', focus)
        }
    }, [])

    const { unread, unread_room: room } = useUnread()
    const { to, state } = unread ? wayToUnread(room) : { to: '/community' }
    useEffect(() => {
        let ended = false
        const back = () => {
            if (document.visibilityState !== 'visible' || !mayAskAgain()) return
            fetchUnread().then(
                (answer) => ended || setUnread(answer),
                () => {}, // the old number stays
            )
        }
        document.addEventListener('visibilitychange', back)
        return () => {
            ended = true
            document.removeEventListener('visibilitychange', back)
        }
    }, [])

    return (
        <div ref={corner} className="pointer-events-none fixed right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))] z-30 size-12">
            <Link
                to={to}
                state={state}
                aria-label={unread ? `Open Community, ${spokenCount(unread)}` : 'Open Community'}
                title="Community"
                style={{ translate: `0 ${-(place ?? 0)}px` }}
                className={`pointer-events-auto grid size-full place-items-center rounded-full bg-fi-accent text-fi-on-accent shadow-lg transition-[opacity,translate] duration-200 hover:bg-fi-accent-hover motion-reduce:transition-none ${
                    place === null ? 'invisible opacity-0' : 'opacity-100'
                }`}
            >
                <MessagesSquare className="size-5" aria-hidden="true" />
                <UnreadBadge count={unread} className="absolute -top-1 -right-1 ring-2 ring-fi-bg" />
            </Link>
        </div>
    )
}

export default CommunityButton
