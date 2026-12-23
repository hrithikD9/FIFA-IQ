import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ToastContext } from '../components/toast-context'
import { deleteNotification, fetchNotificationPrefs, fetchNotifications, markNotificationsRead } from '../services/notificationsApi'
import { TOAST_MS, browserPopupsWanted, browserSupport, setBrowserPopupsWanted, setToastsWanted, toastsWanted } from '../utils/notifications'
import { claimToast, rowToastKeys } from '../utils/toastKeys'
import { armToastSound, playToastSound, setSoundWanted, soundWanted } from '../utils/toastSound'
import { AuthContextObject } from './useAuth'
import { NotificationsContextObject } from './useNotifications'

const POLL_MS = 60_000
const LIST_SIZE = 50
const REJOIN_MS = 2000 // wait before rejoining Realtime after a failure: 2 s, 4 s, 8 s...
const REJOIN_MAX_MS = 5 * 60_000
const ROW_FIELDS = ['id', 'kind', 'title', 'body', 'link', 'image', 'data', 'created_at', 'read_at']

let channelCount = 0 // a fresh topic per subscription, so a channel being removed is never reused

/**
 * Keeps the latest notifications and the unread count fresh: polling every minute and
 * whenever the tab becomes visible, plus new rows pushed by Supabase Realtime as they are
 * written (when Realtime is on for the table; polling covers it otherwise). New ones show
 * as in-app toasts while the tab is visible (unless turned off), else as browser pop-ups
 * when the user has turned those on for this browser. A toast plays a short chime unless
 * the user turned "Notification sound" off (stored per user in this browser).
 */
export const NotificationsProvider = ({ children }) => {
    const navigate = useNavigate()
    const toastApi = useContext(ToastContext) // optional: no toasts without a ToastProvider
    const auth = useContext(AuthContextObject) // optional: no Realtime without a signed-in user
    const supabase = auth?.supabase
    const userId = auth?.user?.id
    const [items, setItems] = useState([])
    const [unread, setUnread] = useState(0)
    const [status, setStatus] = useState('loading')
    const [permission, setPermission] = useState(browserSupport)
    const [wanted, setWanted] = useState(browserPopupsWanted)
    const [toastsOn, setToastsOn] = useState(toastsWanted)
    const [prefs, setPrefs] = useState(null) // notification types; null until loaded
    const newestSeen = useRef(null) // highest id already known; null until the first load
    const popups = useRef(false)
    const toasts = useRef(toastsOn)
    const [soundPref, setSoundPref] = useState(() => ({ userId, on: soundWanted(userId) }))
    const soundOn = soundPref.userId === userId ? soundPref.on : soundWanted(userId)
    const sound = useRef(soundOn)

    useEffect(() => {
        popups.current = wanted && permission === 'granted'
    }, [wanted, permission])

    useEffect(() => {
        toasts.current = toastsOn
    }, [toastsOn])

    useEffect(() => {
        sound.current = soundOn
    }, [soundOn])

    useEffect(() => armToastSound(), []) // audio starts only after the first click or tap

    // The chime for a toast just shown: `soft` for reminders and notifications, `bright`
    // for goals and full time. Silent in a hidden tab, before the first click, with the
    // switch off, and within 2 s of the last one.
    const chime = useCallback((kind = 'soft') => {
        if (toasts.current && sound.current) playToastSound(kind)
    }, [])

    const popup = useCallback(
        (n) => {
            try {
                const note = new window.Notification(n.title, {
                    body: n.body || undefined,
                    icon: n.image || '/favicon.svg',
                    tag: n.tag ?? `fifa-iq-${n.id}`, // the same tag replaces, so other tabs don't repeat it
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

    // An in-app toast while the tab is visible; returns true when the row needs no browser
    // pop-up (shown now, or already shown as a live-score toast or by an earlier delivery).
    const toastRow = useCallback(
        (n) => {
            if (!toastApi || !toasts.current || document.visibilityState !== 'visible') return false
            if (claimToast(rowToastKeys(n))) {
                toastApi.push({
                    type: 'info',
                    title: n.title,
                    message: n.body || undefined,
                    duration: TOAST_MS,
                    onOpen: n.link ? () => navigate(n.link) : undefined,
                })
                chime('soft')
            }
            return true
        },
        [toastApi, navigate, chime],
    )

    const announce = useCallback(
        (n) => {
            if (!toastRow(n) && popups.current) popup(n)
        },
        [toastRow, popup],
    )

    const load = useCallback(
        async (signal) => {
            try {
                const body = await fetchNotifications({ limit: LIST_SIZE }, signal)
                const list = body?.notifications ?? []
                const maxId = list.reduce((m, n) => Math.max(m, n.id), 0)
                if (newestSeen.current !== null) {
                    list.filter((n) => n.id > newestSeen.current && !n.read_at)
                        .slice(0, 3)
                        .forEach(announce)
                }
                newestSeen.current = Math.max(newestSeen.current ?? 0, maxId)
                setItems(list)
                setUnread(body?.unread ?? 0)
                setStatus('ready')
            } catch {
                if (!signal?.aborted) setStatus((s) => (s === 'ready' ? s : 'error'))
            }
        },
        [announce],
    )

    // A row pushed by Realtime: into the bell at once, and announced. The next poll
    // brings the server's own count, and doesn't announce it again (id <= newestSeen).
    const received = useRef(null)
    useEffect(() => {
        received.current = (row) => {
            if (!row?.id || row.read_at) return
            const n = Object.fromEntries(ROW_FIELDS.map((k) => [k, row[k] ?? null]))
            if (newestSeen.current !== null) {
                if (n.id <= newestSeen.current) return
                newestSeen.current = n.id
                setItems((list) => (list.some((x) => x.id === n.id) ? list : [n, ...list].slice(0, LIST_SIZE)))
                setUnread((u) => u + 1)
            }
            announce(n)
        }
    }, [announce])

    // One Realtime channel per tab for the signed-in user's own rows (RLS: own rows only).
    // Removed on sign-out, on a different user, and on unmount. If it fails or closes, polling
    // carries on as before, and the channel is joined again when the tab is visible and the
    // browser online: at once if they already are (a dead connection is often noticed only
    // after the tab is back), else when that happens. Each failure in a row waits longer.
    useEffect(() => {
        if (!userId || typeof supabase?.channel !== 'function') return undefined
        let channel = null // the current one; a removed channel's late callbacks are ignored
        let timer = null
        let failures = 0 // in a row
        let notBefore = 0

        const leave = () => {
            const old = channel
            channel = null
            if (old) supabase.removeChannel(old)
        }
        const join = () => {
            channelCount += 1
            const joined = supabase.channel(`notifications:${userId}:${channelCount}`)
            channel = joined
            joined
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, (payload) =>
                    received.current?.(payload.new),
                )
                .subscribe((state) => {
                    if (channel !== joined) return
                    if (state === 'SUBSCRIBED') failures = 0
                    if (!['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(state)) return
                    leave()
                    notBefore = Date.now() + Math.min(REJOIN_MAX_MS, REJOIN_MS * 2 ** failures)
                    failures += 1
                    rejoin()
                })
        }
        const usable = () => document.visibilityState === 'visible' && navigator.onLine !== false
        const rejoin = () => {
            if (channel || timer || !usable()) return
            timer = setTimeout(() => {
                timer = null
                if (usable()) join()
            }, Math.max(0, notBefore - Date.now()))
        }

        join()
        document.addEventListener('visibilitychange', rejoin)
        window.addEventListener('online', rejoin)
        return () => {
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', rejoin)
            window.removeEventListener('online', rejoin)
            leave()
        }
    }, [supabase, userId])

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

    // The notification types, for the live-score toasts. NotificationSettings puts every
    // change here, so it applies at once.
    useEffect(() => {
        const controller = new AbortController()
        fetchNotificationPrefs(controller.signal)
            .then((body) => setPrefs((current) => current ?? body?.prefs ?? null))
            .catch(() => {}) // not loaded: all on
        return () => controller.abort()
    }, [])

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

    // An alert that isn't a notification row (e.g. "1 hour to kick-off" for a watched match):
    // an in-app toast in a visible tab (if pop-ups are on), else a browser pop-up in a hidden
    // tab (if those are on). `keys` are shared with the live-score toasts, so it shows once.
    const alert = useCallback(
        ({ keys, title, message, link }) => {
            if (document.visibilityState === 'visible') {
                if (toastApi && toasts.current && claimToast(keys)) {
                    toastApi.push({ type: 'info', title, message, duration: TOAST_MS, onOpen: link ? () => navigate(link) : undefined })
                    chime('soft')
                }
            } else if (popups.current && claimToast(keys)) {
                popup({ title, body: message, link, tag: `fifa-iq-${keys[0]}` })
            }
        },
        [toastApi, navigate, popup, chime],
    )

    const setToastsEnabled = useCallback((on) => {
        setToastsWanted(on)
        setToastsOn(on)
    }, [])

    const setSoundEnabled = useCallback(
        (on) => {
            setSoundWanted(userId, on)
            setSoundPref({ userId, on })
            if (on) playToastSound('soft', { preview: true }) // the switch was just clicked, so audio is unlocked
        },
        [userId],
    )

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
            toasts: { enabled: toastsOn },
            setToastsEnabled,
            sound: { enabled: soundOn },
            setSoundEnabled,
            chime,
            alert,
            prefs,
            setPrefs,
        }),
        [status, items, unread, load, markRead, markAllRead, remove, permission, wanted, setBrowserEnabled, toastsOn, setToastsEnabled, soundOn, setSoundEnabled, chime, alert, prefs],
    )

    return <NotificationsContextObject.Provider value={value}>{children}</NotificationsContextObject.Provider>
}
