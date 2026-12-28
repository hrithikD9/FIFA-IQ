import React, { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CheckCheck } from 'lucide-react'
import NotificationItem from '../components/notifications/NotificationItem'
import NotificationSettings from '../components/notifications/NotificationSettings'
import PageTour from '../components/tour/PageTour'
import { Button, Card, EmptyState, Segmented, Skeleton } from '../components/football/ui'
import { useNotifications } from '../context/useNotifications'
import { isNotice } from '../utils/notifications'
import { usePageTitle } from '../hooks/usePageTitle'

const FILTERS = [
    { value: 'all', label: 'All' },
    { value: 'unread', label: 'Unread' },
]

/** All notifications, with filters and notification settings. */
const Notifications = () => {
    usePageTitle('Notifications')
    const { status, items, unread, markRead, markAllRead, remove, refresh, openNotice } = useNotifications()
    const [filter, setFilter] = useState('all')
    const navigate = useNavigate()
    const location = useLocation()

    useEffect(() => {
        if (location.hash === '#settings') document.getElementById('settings')?.scrollIntoView({ behavior: 'smooth' })
    }, [location.hash])

    const shown = filter === 'unread' ? items.filter((n) => !n.read_at) : items
    const open = (n) => {
        if (isNotice(n)) return openNotice(n)
        if (!n.read_at) markRead([n.id])
        if (n.link) navigate(n.link)
    }

    return (
        <div className="flex flex-col gap-6">
            <PageTour id="notifications" ready={status === 'ready'} />
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl font-bold text-fi-strong sm:text-[40px]">Notifications</h1>
                    <p className="mt-1 text-[15px] text-fi-muted">
                        Results, reminders and news about what you follow. National-team friendlies and qualifiers arrive about a day
                        late, from the daily results update.
                    </p>
                </div>
            </header>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
                <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                        <Segmented options={FILTERS} value={filter} onChange={setFilter} label="Show" data-tour="notifications-filter" />
                        {unread > 0 && (
                            <Button onClick={markAllRead} className="min-h-9 text-xs">
                                <CheckCheck className="size-4" aria-hidden="true" /> Mark all read ({unread})
                            </Button>
                        )}
                    </div>

                    {status === 'loading' && <Skeleton className="h-80" />}
                    {status === 'error' && (
                        <div role="alert" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
                            <p className="font-medium text-fi-text">Couldn’t load notifications</p>
                            <p className="max-w-md text-sm text-fi-muted">Check your connection and try again.</p>
                            <Button onClick={refresh}>Try again</Button>
                        </div>
                    )}
                    {status === 'ready' && shown.length === 0 && (
                        <EmptyState title={filter === 'unread' ? 'You’re all caught up' : 'No notifications yet'}>
                            {filter === 'unread'
                                ? 'No unread notifications.'
                                : 'Follow clubs, national teams and players and you’ll get results, match reminders, league moves and more here.'}
                        </EmptyState>
                    )}
                    {shown.length > 0 && (
                        <ul className="flex flex-col divide-y divide-fi-border/50">
                            {shown.map((n) => (
                                <NotificationItem key={n.id} n={n} onOpen={open} onRemove={remove} />
                            ))}
                        </ul>
                    )}
                    {items.length >= 50 && <p className="px-2 text-xs text-fi-muted">Showing your latest 50 notifications.</p>}
                </Card>

                <div>
                    <NotificationSettings />
                </div>
            </div>
        </div>
    )
}

export default Notifications
