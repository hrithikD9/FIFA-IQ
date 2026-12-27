import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Bell, CheckCheck, Settings } from 'lucide-react'
import { useNotifications } from '../../context/useNotifications'
import { MATCH_INVITE, isNotice, isOpenInvite } from '../../utils/notifications'
import InviteBox from '../community/InviteBox'
import MatchInviteBox from '../community/MatchInviteBox'
import NoticeBox from './NoticeBox'
import NotificationItem from './NotificationItem'

const PREVIEW = 6

/** Header bell: unread badge and a dropdown with the latest notifications. Also shows the notice or invitation box, wherever it was opened from. */
const NotificationBell = () => {
    const { status, items, unread, markRead, markAllRead, notice, openNotice, closeNotice } = useNotifications()
    const [open, setOpen] = useState(false)
    const ref = useRef(null)
    const button = useRef(null)
    const navigate = useNavigate()

    useEffect(() => {
        if (!open) return undefined
        const onDown = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false)
        const onKey = (e) => e.key === 'Escape' && setOpen(false)
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('mousedown', onDown)
            document.removeEventListener('keydown', onKey)
        }
    }, [open])

    // After the notice box closes, the browser puts the focus back where it was. If that is gone (a toast, or a
    // row of the closed dropdown), the bell gets it.
    useEffect(() => {
        if (!notice) return undefined
        const bell = button.current
        return () => {
            if (document.activeElement === document.body) bell.focus()
        }
    }, [notice])

    if (status === 'unavailable') return null
    const Box = !notice || !isOpenInvite(notice) ? NoticeBox : notice.kind === MATCH_INVITE ? MatchInviteBox : InviteBox

    const openItem = (n) => {
        setOpen(false)
        if (isNotice(n)) return openNotice(n)
        if (!n.read_at) markRead([n.id])
        if (n.link) navigate(n.link)
    }

    const label = unread ? `Notifications, ${unread} unread` : 'Notifications'
    return (
        <div ref={ref} className="relative">
            <button
                ref={button}
                type="button"
                onClick={() => setOpen((o) => !o)}
                data-tour="notifications"
                aria-label={label}
                aria-expanded={open}
                aria-haspopup="dialog"
                className={`relative grid size-11 place-items-center rounded-full border bg-fi-nav text-fi-strong transition-colors hover:border-fi-accent/50 ${
                    open ? 'border-fi-accent/60' : 'border-fi-border'
                }`}
            >
                <Bell className="size-5" aria-hidden="true" />
                {unread > 0 && (
                    <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-fi-live px-1 text-[11px] font-bold text-white ring-2 ring-fi-bg dark:text-[#11152A]">
                        {unread > 99 ? '99+' : unread}
                    </span>
                )}
            </button>

            {open && (
                <div
                    role="dialog"
                    aria-label="Notifications"
                    className="fixed inset-x-4 top-[calc(5rem+env(safe-area-inset-top))] z-40 overflow-hidden sm:absolute sm:inset-x-auto sm:top-14 sm:right-0 sm:w-[min(400px,calc(100vw-2rem))] rounded-2xl border border-fi-border bg-fi-surface shadow-2xl shadow-black/50"
                >
                    <div className="flex items-center justify-between gap-3 border-b border-fi-border px-4 py-3">
                        <p className="font-display text-base font-semibold text-fi-strong">
                            Notifications {unread > 0 && <span className="text-sm font-normal text-fi-muted">· {unread} unread</span>}
                        </p>
                        {unread > 0 && (
                            <button type="button" onClick={markAllRead} className="inline-flex items-center gap-1.5 text-xs font-semibold text-fi-link hover:text-fi-accent-light">
                                <CheckCheck className="size-4" aria-hidden="true" /> Mark all read
                            </button>
                        )}
                    </div>

                    <div className="max-h-[min(420px,calc(100dvh-13rem))] overflow-y-auto p-1.5 [scrollbar-width:thin]">
                        {status === 'error' && <p className="px-3 py-6 text-center text-sm text-fi-muted">Couldn’t load notifications.</p>}
                        {status === 'loading' && <p className="px-3 py-6 text-center text-sm text-fi-muted">Loading…</p>}
                        {status === 'ready' && items.length === 0 && (
                            <p className="px-4 py-8 text-center text-sm leading-relaxed text-fi-muted">
                                No notifications yet. Follow clubs, national teams and players to get results, reminders and more.
                            </p>
                        )}
                        {items.length > 0 && (
                            <ul className="flex flex-col">
                                {items.slice(0, PREVIEW).map((n) => (
                                    <NotificationItem key={n.id} n={n} onOpen={openItem} compact />
                                ))}
                            </ul>
                        )}
                    </div>

                    <div className="flex items-center justify-between border-t border-fi-border px-4 py-3 text-sm">
                        <Link to="/notifications" onClick={() => setOpen(false)} className="font-semibold text-fi-link hover:text-fi-accent-light">
                            See all notifications →
                        </Link>
                        <Link
                            to="/notifications#settings"
                            onClick={() => setOpen(false)}
                            aria-label="Notification settings"
                            className="grid size-8 place-items-center rounded-lg text-fi-muted hover:bg-fi-strong/[0.04] hover:text-fi-strong"
                        >
                            <Settings className="size-4" aria-hidden="true" />
                        </Link>
                    </div>
                </div>
            )}

            {notice && <Box notice={notice} onClose={closeNotice} />}
        </div>
    )
}

export default NotificationBell
