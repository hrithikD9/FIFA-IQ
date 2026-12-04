import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { deleteNotification, fetchNotifications, markNotificationsRead } from '../services/notificationsApi'
import { browserPopupsWanted, browserSupport, setBrowserPopupsWanted } from '../utils/notifications'
import { NotificationsContextObject } from './useNotifications'

const POLL_MS = 60_000
const LIST_SIZE = 50

/**
 * Keeps the latest notifications and the unread count fresh (polling every minute
 * and whenever the tab becomes visible), and shows browser pop-ups for new ones
 * when the user has turned them on for this browser.
 */
export const NotificationsProvider = ({ children }) => {
    const navigate = useNavigate()
    const [items, setItems] = useState([])
    const [unread, setUnread] = useState(0)
    const [status, setStatus] = useState('loading')
    const [permission, setPermission] = useState(browserSupport)
    const [wanted, setWanted] = useState(browserPopupsWanted)
    const newestSeen = useRef(null) // highest id already known; null until the first load
    const popups = useRef(false)

    useEffect(() => {
        popups.current = wanted && permission === 'granted'
    }, [wanted, permission])

    const popup = useCallback(
        (n) => {
            try {
                const note = new window.Notification(n.title, {
                    body: n.body || undefined,
                    icon: n.image || '/favicon.svg',
                    tag: `fifa-iq-${n.id}`,
                })
                note.onclick = () => {
                    window.focus()
                    if (n.link) navigate(n.link)
                    note.close()
                }
            } catch {
                // Some browsers only allow notifications from a service worker; the bell still works.
            }
        },
        [navigate],
    )

    const load = useCallback(
        async (signal) => {
            try {
                const body = await fetchNotifications({ limit: LIST_SIZE }, signal)
                const list = body?.notifications ?? []
                const maxId = list.reduce((m, n) => Math.max(m, n.id), 0)
                if (newestSeen.current !== null && popups.current) {
                    list.filter((n) => n.id > newestSeen.current && !n.read_at)
                        .slice(0, 3)
                        .forEach(popup)
                }
                newestSeen.current = Math.max(newestSeen.current ?? 0, maxId)
                setItems(list)
                setUnread(body?.unread ?? 0)
                setStatus('ready')
            } catch {
                if (!signal?.aborted) setStatus((s) => (s === 'ready' ? s : 'error'))
            }
        },
        [popup],
    )

    useEffect(() => {
        const controller = new AbortController()
        const first = setTimeout(() => load(controller.signal), 0)
        const id = setInterval(() => load(controller.signal), POLL_MS)
        const onVisible = () => document.visibilityState === 'visible' && load(controller.signal)
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            controller.abort()
            clearTimeout(first)
            clearInterval(id)
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [load])

    const markRead = useCallback(async (ids) => {
        const now = new Date().toISOString()
        const set = new Set(ids)
        setItems((list) => list.map((n) => (set.has(n.id) && !n.read_at ? { ...n, read_at: now } : n)))
        try {
            const body = await markNotificationsRead(ids)
            setUnread(body?.unread ?? 0)
        } catch {
            // Stays unread on the server; the next refresh shows the true state.
        }
    }, [])

    const markAllRead = useCallback(async () => {
        const now = new Date().toISOString()
        setItems((list) => list.map((n) => (n.read_at ? n : { ...n, read_at: now })))
        setUnread(0)
        try {
            await markNotificationsRead(null)
        } catch {
            // see markRead
        }
    }, [])

    const remove = useCallback(
        async (id) => {
            if (items.some((n) => n.id === id && !n.read_at)) setUnread((u) => Math.max(0, u - 1))
            setItems((list) => list.filter((n) => n.id !== id))
            try {
                await deleteNotification(id)
            } catch {
                // see markRead
            }
        },
        [items],
    )

    const setBrowserEnabled = useCallback(async (on) => {
        let current = browserSupport()
        if (on && current === 'default') {
            current = await window.Notification.requestPermission()
        }
        setPermission(current)
        setBrowserPopupsWanted(on)
        setWanted(on)
    }, [])

    const value = useMemo(
        () => ({
            status,
            items,
            unread,
            refresh: () => load(),
            markRead,
            markAllRead,
            remove,
            browser: { permission, enabled: wanted && permission === 'granted' },
            setBrowserEnabled,
        }),
        [status, items, unread, load, markRead, markAllRead, remove, permission, wanted, setBrowserEnabled],
    )

    return <NotificationsContextObject.Provider value={value}>{children}</NotificationsContextObject.Provider>
}
