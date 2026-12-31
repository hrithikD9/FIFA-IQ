import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import { Database, Menu, X } from 'lucide-react'
import { FollowsProvider } from '../../context/FollowsContext'
import { NotificationsProvider } from '../../context/NotificationsContext'
import NotificationBell from '../notifications/NotificationBell'
import LiveToasts from '../notifications/LiveToasts'
import AskNotifications from '../notifications/AskNotifications'
import AskWeeklyEmail from '../notifications/AskWeeklyEmail'
import UserMenu from './UserMenu'
import { PlayerAvatar, Pill } from '../football/ui'
import { useDemoMode } from '../../hooks/useDemoMode'
import { useAuth } from '../../context/useAuth'
import { useNewsOn } from '../../hooks/useNewsOn'
import { useLiveMatches } from '../../hooks/useLiveMatches'
import { useRole } from '../../hooks/useRole'
import { LiveFeedContext } from '../../context/useLiveFeed'
import { PushDeviceProvider } from '../../context/PushDeviceContext'
import { WatchedMatchesProvider } from '../../context/WatchedMatchesContext'
import CommunityButton from '../community/CommunityButton'
import CommunityPrompts from '../community/CommunityPrompts'
import ThemeToggle from './ThemeToggle'
import InstallApp from '../pwa/InstallApp'

const NAV = [
    { to: '/', label: 'Home', end: true },
    { to: '/dashboard', label: 'Dashboard' },
    { to: '/live', label: 'Live Scores', live: true },
    { to: '/fixtures', label: 'Fixtures' },
    { to: '/results', label: 'Results / Scorecards' },
    { to: '/teams', label: 'Teams' },
    { to: '/players', label: 'Players' },
    { to: '/predict', label: 'Match Prediction' },
    { to: '/league', label: 'Fan vs AI League', tour: 'nav-league' },
    { to: '/history', label: 'Football History' },
    { to: '/legends', label: 'Legends', tour: 'nav-legends' },
]
const NEWS = { to: '/news', label: 'News' }
const COMMUNITY = { to: '/community', label: 'Community' }
const MODERATION = { to: '/moderation', label: 'Moderation' }

const DESKTOP_QUERY = '(min-width: 1024px)'
const DOCKED_KEY = 'fi-sidebar-docked'
// Pages that open full width; the sidebar comes up as a drawer from the menu button.
const DRAWER_PAGES = new Set(['/'])
// Also open before a club and a national team are chosen.
const OPEN_PAGES = new Set(['/privacy', '/terms', '/weekly-email'])

function useIsDesktop() {
    const [desktop, setDesktop] = useState(() => window.matchMedia?.(DESKTOP_QUERY).matches ?? true)
    useEffect(() => {
        const mq = window.matchMedia?.(DESKTOP_QUERY)
        if (!mq) return undefined
        const onChange = (e) => setDesktop(e.matches)
        mq.addEventListener('change', onChange)
        return () => mq.removeEventListener('change', onChange)
    }, [])
    return desktop
}

const readDocked = () => {
    try {
        return window.localStorage.getItem(DOCKED_KEY) !== 'off'
    } catch {
        return true
    }
}

const saveDocked = (on) => {
    try {
        window.localStorage.setItem(DOCKED_KEY, on ? 'on' : 'off')
    } catch {
        // Private mode: the choice lasts until reload.
    }
}

/** Brand, page links and the data-source note; shared by the docked sidebar and the drawer. */
const SidebarContent = ({ liveCount, isAdmin, role, news, user, onNavigate }) => (
    <>
        <div className="flex items-center gap-3 px-2">
            <span className="grid size-10 place-items-center rounded-xl bg-fi-accent font-display text-sm font-bold text-fi-on-accent">
                IQ
            </span>
            <p className="text-sm font-semibold text-fi-strong">FIFA-IQ</p>
        </div>

        <nav aria-label="Main" className="mt-8 flex flex-col gap-1">
            {[...NAV.slice(0, 2), news && NEWS, ...NAV.slice(2), role?.community && COMMUNITY, role?.can_moderate && MODERATION].filter(Boolean).map((item) => (
                <NavLink
                    key={item.to}
                    to={item.to === '/dashboard' && isAdmin ? '/admin' : item.to}
                    end={item.end}
                    onClick={onNavigate}
                    data-tour={item.tour}
                    className={({ isActive }) =>
                        `flex min-h-11 shrink-0 items-center justify-between gap-3 whitespace-nowrap rounded-xl border px-4 text-[15px] transition-colors ${
                            isActive
                                ? 'border-fi-accent/30 bg-fi-nav text-fi-strong'
                                : 'border-transparent text-fi-muted hover:bg-fi-strong/[0.03] hover:text-fi-text'
                        }`
                    }
                >
                    {item.label}
                    {item.live && liveCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-fi-live/10 px-2 dark:bg-fi-live/15 py-0.5 text-[10px] font-bold uppercase text-fi-live">
                            <span className="size-1.5 animate-pulse rounded-full bg-current" aria-hidden="true" />
                            Live
                        </span>
                    )}
                </NavLink>
            ))}
        </nav>

        {user && (
            <Link
                to="/profile"
                onClick={onNavigate}
                className="mt-6 flex min-h-11 items-center gap-3 rounded-xl border border-fi-border bg-fi-surface px-3 py-2 hover:border-fi-accent/50"
            >
                <PlayerAvatar name={user.fullName || user.email} photoUrl={user.avatarUrl} size="xs" />
                <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-fi-strong">{user.fullName || user.email?.split('@')[0]}</span>
                    <span className="block text-xs text-fi-muted">Your profile</span>
                </span>
            </Link>
        )}

        <InstallApp className="mt-6" />

        <div className="mt-6 rounded-2xl border border-fi-border bg-fi-surface p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-fi-strong">
                <Database className="size-4 text-fi-accent" aria-hidden="true" /> Data source
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-fi-muted">
                Fixtures, results and squads from football-data.org; goal scorers and line-ups from Highlightly; goal scorers
                and red cards in notifications from{' '}
                <a href="https://www.api-football.com" target="_blank" rel="noreferrer noopener" className="font-medium text-fi-link hover:text-fi-accent-light">
                    API-Football
                </a>
                ; player photos from TheSportsDB and Wikipedia. Scores can be a few minutes late.
            </p>
        </div>
    </>
)

/** Slide-in sidebar over the page, with a dimmed backdrop (homepage and small screens). */
const Drawer = ({ open, onClose, children }) => {
    const panelRef = useRef(null)

    useEffect(() => {
        if (!open) return undefined
        const onKey = (e) => {
            if (e.key === 'Escape') return onClose()
            // Keep Tab and Shift+Tab inside the open drawer.
            if (e.key !== 'Tab' || !panelRef.current) return undefined
            const items = [...panelRef.current.querySelectorAll('a[href], button:not([disabled])')]
            const first = items[0]
            const last = items[items.length - 1]
            const inside = panelRef.current.contains(document.activeElement)
            if (e.shiftKey && (!inside || document.activeElement === first || document.activeElement === panelRef.current)) {
                e.preventDefault()
                last?.focus()
            } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
                e.preventDefault()
                first?.focus()
            }
            return undefined
        }
        document.addEventListener('keydown', onKey)
        const overflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        panelRef.current?.focus()
        return () => {
            document.removeEventListener('keydown', onKey)
            document.body.style.overflow = overflow
        }
    }, [open, onClose])

    return (
        <div
            className={`fixed inset-0 z-50 transition-[visibility] duration-300 ${open ? 'visible' : 'invisible'}`}
            aria-hidden={!open}
            inert={!open}
        >
            <div
                className={`absolute inset-0 bg-black/60 backdrop-blur-[2px] transition-opacity duration-300 motion-reduce:transition-none ${
                    open ? 'opacity-100' : 'opacity-0'
                }`}
                onClick={onClose}
                data-testid="sidebar-backdrop"
            />
            <aside
                id="app-sidebar-drawer"
                ref={panelRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-label="Menu"
                className={`absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto border-r border-fi-border bg-fi-bg pr-4 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] pl-[calc(1rem+env(safe-area-inset-left))] shadow-[24px_0_60px_-20px_rgba(0,0,0,0.7)] outline-none transition-transform duration-300 ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none ${
                    open ? 'translate-x-0' : '-translate-x-full'
                }`}
            >
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close menu"
                    className="absolute top-[calc(1rem+env(safe-area-inset-top))] right-3 grid size-9 place-items-center rounded-lg text-fi-muted hover:bg-fi-strong/[0.05] hover:text-fi-strong"
                >
                    <X className="size-5" aria-hidden="true" />
                </button>
                {children}
            </aside>
        </div>
    )
}

const AppShell = () => {
    const demo = useDemoMode()
    const news = useNewsOn()
    const { user } = useAuth()
    const location = useLocation()
    const live = useLiveMatches() // the Live badge and the live-score toasts
    const liveCount = live?.matches.length ?? 0
    const { data: role, loading: roleLoading } = useRole()
    const isDesktop = useIsDesktop()
    const [docked, setDocked] = useState(readDocked)
    const [drawerOpen, setDrawerOpen] = useState(false)
    const menuButton = useRef(null)

    // Desktop app pages keep the sidebar docked (unless hidden); the homepage and
    // small screens open it as a drawer.
    const drawerMode = !isDesktop || DRAWER_PAGES.has(location.pathname)
    const showDocked = !drawerMode && docked

    const closeDrawer = useCallback(() => {
        setDrawerOpen(false)
        menuButton.current?.focus()
    }, [])

    // A new page (or switching to docked mode) closes the drawer.
    const [drawerPath, setDrawerPath] = useState(location.pathname)
    if (drawerPath !== location.pathname) {
        setDrawerPath(location.pathname)
        setDrawerOpen(false)
    }

    const toggle = () => {
        if (drawerMode) {
            setDrawerOpen((o) => !o)
        } else {
            setDocked((d) => {
                saveDocked(!d)
                return !d
            })
        }
    }

    // Every account chooses a club and national team before using the app.
    if (user?.needsOnboarding && !OPEN_PAGES.has(location.pathname)) return <Navigate to="/welcome" replace state={{ from: location }} />

    const inCommunity = location.pathname.startsWith(COMMUNITY.to)
    const communityButton = Boolean(role?.community) && !inCommunity
    const menuLabel = drawerMode ? (drawerOpen ? 'Close menu' : 'Open menu') : showDocked ? 'Hide sidebar' : 'Show sidebar'

    return (
        <FollowsProvider>
        <PushDeviceProvider key={user?.id ?? 'none'} userId={user?.id}>
        <NotificationsProvider community={Boolean(role?.community)}>
        <WatchedMatchesProvider key={user?.id ?? 'none'} userId={user?.id}>
        <LiveFeedContext.Provider value={live}>
        <LiveToasts poll={live} />
        {role?.community && <CommunityPrompts />}
        {user && !user.needsOnboarding && !roleLoading && <AskNotifications key={user.id} user={user} />}
        {user?.favoriteClub && <AskWeeklyEmail key={`email-${user.id}`} user={user} />}
        <div className="min-h-dvh bg-fi-bg font-body text-fi-text">
            <header className="sticky top-0 z-40 flex h-[calc(77px+env(safe-area-inset-top))] items-center justify-between gap-4 border-b border-fi-border bg-fi-bg/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur max-[337px]:gap-2 sm:px-8">
                {/* Below 337 px the name fits on one line only with smaller gaps. */}
                <div className="flex items-center gap-3 max-[337px]:gap-2">
                    <button
                        ref={menuButton}
                        type="button"
                        data-tour="menu"
                        onClick={toggle}
                        aria-label={menuLabel}
                        title={menuLabel}
                        aria-expanded={drawerMode ? drawerOpen : showDocked}
                        aria-controls={drawerMode ? 'app-sidebar-drawer' : 'app-sidebar'}
                        className="grid size-11 place-items-center rounded-xl border border-fi-border bg-fi-surface text-fi-text transition-colors hover:border-fi-accent/50 hover:text-fi-strong"
                    >
                        <Menu className="size-5" aria-hidden="true" />
                    </button>
                    <Link to="/" aria-label="FIFA-IQ home" className="font-display text-2xl font-bold tracking-tight text-fi-accent-light">
                        FIFA-IQ
                    </Link>
                </div>
                <div className="flex items-center gap-3 max-[337px]:gap-1.5">
                {demo && (
                    <span title="Football data comes from a saved snapshot" className="inline-flex">
                        <Pill tone="momentum">Demo data</Pill>
                    </span>
                )}
                <ThemeToggle />
                <NotificationBell />
                <UserMenu />
                </div>
            </header>

            <div className="flex">
                {showDocked && (
                    <aside
                        id="app-sidebar"
                        className="sticky top-[calc(77px+env(safe-area-inset-top))] h-[calc(100dvh-77px-env(safe-area-inset-top))] w-60 shrink-0 overflow-y-auto border-r border-fi-border px-4 py-6 [scrollbar-color:#232838_transparent] [scrollbar-width:thin]"
                    >
                        <SidebarContent liveCount={liveCount} isAdmin={Boolean(user?.isAdmin)} role={role} news={news} user={user} />
                    </aside>
                )}
                {/* With the floating button: room for it at the end of the page. */}
                <main
                    className={`min-w-0 flex-1 px-4 pt-6 sm:px-8 ${
                        communityButton ? 'pb-[calc(5.5rem+env(safe-area-inset-bottom))]' : 'pb-[calc(1.5rem+env(safe-area-inset-bottom))]'
                    }`}
                >
                    <div className={`mx-auto ${inCommunity ? '' : showDocked ? 'max-w-[1180px]' : 'max-w-[1400px]'}`}>
                        <Outlet />
                    </div>
                </main>
            </div>
            {communityButton && <CommunityButton key={location.pathname} />}

            {drawerMode && (
                <Drawer open={drawerOpen} onClose={closeDrawer}>
                    <SidebarContent liveCount={liveCount} isAdmin={Boolean(user?.isAdmin)} role={role} news={news} user={user} onNavigate={closeDrawer} />
                </Drawer>
            )}
        </div>
        </LiveFeedContext.Provider>
        </WatchedMatchesProvider>
        </NotificationsProvider>
        </PushDeviceProvider>
        </FollowsProvider>
    )
}

export default AppShell
