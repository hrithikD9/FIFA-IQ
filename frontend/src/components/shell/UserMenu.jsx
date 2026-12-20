import React, { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { LogOut, UserRound } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { initials } from '../../utils/football'

/** Header avatar: opens a small menu with "My profile" and "Log out". */
const UserMenu = () => {
    const { user, logout } = useAuth()
    const navigate = useNavigate()
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(false)
    const ref = useRef(null)
    const button = useRef(null)
    const items = useRef([])
    const menuId = useId()
    const displayName = user?.fullName || user?.email || 'Account'

    useEffect(() => {
        if (!open) return undefined
        items.current[0]?.focus()
        const onDown = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false)
        const onKey = (e) => {
            if (e.key !== 'Escape') return
            setOpen(false)
            button.current?.focus()
        }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('mousedown', onDown)
            document.removeEventListener('keydown', onKey)
        }
    }, [open])

    // Arrow keys move between the menu items.
    const onMenuKey = (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const list = items.current.filter(Boolean)
        const i = list.indexOf(document.activeElement)
        const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length
        list[next]?.focus()
    }

    const signOut = async () => {
        setBusy(true)
        try {
            await logout?.()
            setOpen(false)
            navigate('/login')
        } finally {
            setBusy(false)
        }
    }

    const item = 'flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-semibold outline-none transition-colors'
    return (
        <div ref={ref} className="relative">
            <button
                ref={button}
                type="button"
                onClick={() => setOpen((o) => !o)}
                data-tour="account"
                aria-label={`Account: ${displayName}`}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={open ? menuId : undefined}
                title={displayName}
                className={`grid size-11 place-items-center overflow-hidden rounded-full border bg-fi-nav text-sm font-semibold text-fi-strong transition-colors hover:border-fi-accent/50 ${
                    open ? 'border-fi-accent/60' : 'border-fi-border'
                }`}
            >
                {user?.avatarUrl ? (
                    <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />
                ) : (
                    initials(user?.fullName || user?.email?.split('@')[0])
                )}
            </button>

            {open && (
                <div className="absolute top-14 right-0 z-40 w-64 overflow-hidden rounded-2xl border border-fi-border bg-fi-surface shadow-2xl shadow-black/50">
                    <div className="border-b border-fi-border/70 px-4 py-3">
                        <p className="truncate text-sm font-semibold text-fi-strong">{user?.fullName || 'Signed in'}</p>
                        {user?.email && <p className="truncate text-xs text-fi-muted">{user.email}</p>}
                    </div>
                    <div id={menuId} role="menu" aria-label="Account" className="flex flex-col p-1.5" onKeyDown={onMenuKey}>
                        <Link
                            ref={(el) => {
                                items.current[0] = el
                            }}
                            to="/profile"
                            role="menuitem"
                            onClick={() => setOpen(false)}
                            className={`${item} text-fi-text hover:bg-fi-nav hover:text-fi-strong focus-visible:bg-fi-nav focus-visible:text-fi-strong`}
                        >
                            <UserRound className="size-4 text-fi-accent-light" aria-hidden="true" /> My profile
                        </Link>
                        <button
                            ref={(el) => {
                                items.current[1] = el
                            }}
                            type="button"
                            role="menuitem"
                            onClick={signOut}
                            disabled={busy}
                            className={`${item} text-fi-loss hover:bg-fi-loss/10 focus-visible:bg-fi-loss/10 disabled:opacity-60`}
                        >
                            <LogOut className="size-4" aria-hidden="true" /> {busy ? 'Logging out…' : 'Log out'}
                        </button>
                    </div>
                </div>
            )}
        </div>
    )
}

export default UserMenu
