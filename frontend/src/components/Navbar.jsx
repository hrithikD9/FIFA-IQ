import React, { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { ChevronDown, LayoutDashboard, LogOut, Menu, ShieldCheck, UserRound, X } from 'lucide-react'
import { useAuth } from '../context/useAuth'
import { useNewsOn } from '../hooks/useNewsOn'
import { PlayerAvatar } from './football/ui'
import ThemeToggle from './shell/ThemeToggle'
import InstallApp from './pwa/InstallApp'

const linkClass = ({ isActive }) =>
    `inline-flex min-h-10 items-center rounded-lg px-3 text-[15px] font-medium transition-colors ${
        isActive ? 'text-fi-strong' : 'text-fi-muted hover:text-fi-text'
    }`

/** Public site header (homepage, football history, legends). The app pages use the sidebar shell. */
const Navbar = () => {
    const navigate = useNavigate()
    const { isAuthenticated, user, logout } = useAuth()
    const newsOn = useNewsOn()
    const [menuOpen, setMenuOpen] = useState(false)
    const [mobileOpen, setMobileOpen] = useState(false)
    const menuRef = useRef(null)
    const name = user?.firstName || user?.fullName || user?.email?.split('@')[0] || 'Account'
    const home = user?.isAdmin ? '/admin' : '/dashboard'

    useEffect(() => {
        const close = (event) => {
            if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false)
        }
        const onKey = (event) => event.key === 'Escape' && (setMenuOpen(false), setMobileOpen(false))
        document.addEventListener('mousedown', close)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('mousedown', close)
            document.removeEventListener('keydown', onKey)
        }
    }, [])

    const signOut = async () => {
        setMenuOpen(false)
        await logout()
        navigate('/login')
    }

    const links = [
        { to: '/', label: 'Home', end: true },
        ...(newsOn ? [{ to: '/news', label: 'News' }] : []),
        { to: '/history', label: 'Football history' },
        { to: '/legends', label: 'Legends' },
        ...(isAuthenticated
            ? [
                  { to: '/fixtures', label: 'Fixtures' },
                  { to: '/predict', label: 'Match prediction' },
              ]
            : []),
    ]

    return (
        <header className="sticky top-0 z-40 border-b border-fi-border bg-fi-bg/90 pt-[env(safe-area-inset-top)] font-body backdrop-blur">
            <nav className="mx-auto flex h-[72px] max-w-[1400px] items-center gap-6 px-4 sm:px-6 lg:px-10" aria-label="Main">
                <Link to="/" className="font-display text-2xl font-bold tracking-tight text-fi-accent-light">
                    FIFA-IQ
                </Link>
                <ul className="hidden items-center gap-1 md:flex">
                    {links.map((l) => (
                        <li key={l.to}>
                            <NavLink to={l.to} end={l.end} className={linkClass}>
                                {l.label}
                            </NavLink>
                        </li>
                    ))}
                </ul>

                <div className="ml-auto flex items-center gap-2">
                    <ThemeToggle className="size-10" />
                    {isAuthenticated ? (
                        <>
                            <Link
                                to={home}
                                className="hidden min-h-10 items-center gap-2 rounded-xl border border-fi-border bg-fi-surface px-3.5 text-sm font-semibold text-fi-strong hover:border-fi-accent/50 sm:inline-flex"
                            >
                                <LayoutDashboard className="size-4 text-fi-accent" aria-hidden="true" />
                                {user?.isAdmin ? 'Admin' : 'Dashboard'}
                            </Link>
                            <div className="relative" ref={menuRef}>
                                <button
                                    type="button"
                                    onClick={() => setMenuOpen((v) => !v)}
                                    aria-expanded={menuOpen}
                                    aria-haspopup="menu"
                                    className="flex min-h-10 items-center gap-2 rounded-full border border-fi-border bg-fi-surface py-1 pr-2.5 pl-1 hover:border-fi-accent/50"
                                >
                                    <PlayerAvatar name={user?.fullName || name} photoUrl={user?.avatarUrl} size="xs" />
                                    <span className="hidden max-w-32 truncate text-sm font-medium text-fi-text sm:block">{name}</span>
                                    <ChevronDown className={`size-4 text-fi-muted transition-transform ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                                </button>
                                {menuOpen && (
                                    <div
                                        role="menu"
                                        className="absolute right-0 mt-2 w-64 rounded-2xl border border-fi-border bg-fi-surface p-2 shadow-2xl"
                                    >
                                        <div className="border-b border-fi-border px-3 py-2.5">
                                            <p className="truncate font-semibold text-fi-strong">{user?.fullName || name}</p>
                                            <p className="truncate text-xs text-fi-muted">{user?.email}</p>
                                        </div>
                                        {[
                                            { to: home, label: user?.isAdmin ? 'Admin overview' : 'Dashboard', icon: user?.isAdmin ? ShieldCheck : LayoutDashboard },
                                            { to: '/profile', label: 'Profile & security', icon: UserRound },
                                        ].map((item) => (
                                            <Link
                                                key={item.to}
                                                to={item.to}
                                                role="menuitem"
                                                onClick={() => setMenuOpen(false)}
                                                className="mt-1 flex min-h-10 items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-fi-text hover:bg-fi-strong/[0.04] hover:text-fi-strong"
                                            >
                                                <item.icon className="size-4 text-fi-muted" aria-hidden="true" />
                                                {item.label}
                                            </Link>
                                        ))}
                                        <button
                                            type="button"
                                            role="menuitem"
                                            onClick={signOut}
                                            className="mt-1 flex min-h-10 w-full items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-fi-loss hover:bg-fi-loss/10"
                                        >
                                            <LogOut className="size-4" aria-hidden="true" /> Sign out
                                        </button>
                                    </div>
                                )}
                            </div>
                        </>
                    ) : (
                        <>
                            <Link to="/login" className="hidden min-h-10 items-center px-3 text-sm font-semibold text-fi-text hover:text-fi-strong sm:inline-flex">
                                Sign in
                            </Link>
                            <Link
                                to="/signup"
                                className="inline-flex min-h-10 items-center rounded-xl bg-fi-accent px-4 text-sm font-semibold text-fi-on-accent hover:bg-fi-accent-hover"
                            >
                                Get started
                            </Link>
                        </>
                    )}
                    <button
                        type="button"
                        onClick={() => setMobileOpen((v) => !v)}
                        aria-expanded={mobileOpen}
                        aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
                        className="grid size-10 place-items-center rounded-xl border border-fi-border text-fi-text md:hidden"
                    >
                        {mobileOpen ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}
                    </button>
                </div>
            </nav>
            {mobileOpen && (
                <ul className="flex flex-col gap-1 border-t border-fi-border px-4 py-3 md:hidden">
                    {[...links, ...(isAuthenticated ? [] : [{ to: '/login', label: 'Sign in' }])].map((l) => (
                        <li key={l.to}>
                            <NavLink to={l.to} end={l.end} className={linkClass} onClick={() => setMobileOpen(false)}>
                                {l.label}
                            </NavLink>
                        </li>
                    ))}
                    <li className="mt-2 empty:hidden">
                        <InstallApp />
                    </li>
                </ul>
            )}
        </header>
    )
}

export default Navbar
