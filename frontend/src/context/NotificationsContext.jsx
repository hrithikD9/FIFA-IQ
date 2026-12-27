import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ToastContext } from '../components/toast-context'
import { useRealtimeChannel } from '../hooks/useRealtimeChannel'
import { deleteNotification, fetchNotificationPrefs, fetchNotifications, markNotificationsRead } from '../services/notificationsApi'
import { MATCH_INVITE, TOAST_MS, MENTION, brief, browserPopupsWanted, browserSupport, isNotice, isOpenInvite, isSameInvite, setBrowserPopupsWanted, setToastsWanted, toastsWanted } from '../utils/notifications'
import { claimToast, rowToastKeys } from '../utils/toastKeys'
import { armToastSound, playToastSound, setSoundWanted, soundWanted } from '../utils/toastSound'
import { AuthContextObject } from './useAuth'
import { NotificationsContextObject } from './useNotifications'

const POLL_MS = 60_000
const LIST_SIZE = 50
const INVITES_CHANNEL = 'fifa-iq-invitations'
const ROW_FIELDS = ['id', 'kind', 'title', 'body', 'link', 'image', 'data', 'created_at', 'read_at']

/**
 * Keeps the latest notifications and the unread count fresh: polling every minute and
 * whenever the tab becomes visible, plus new rows pushed by Supabase Realtime as they are
 * written (when Realtime is on for the table; polling covers it otherwise). New ones show
 * as in-app toasts while the tab is visible (unless turned off), else as browser pop-ups
 * when the user has turned those on for this browser. A toast plays a short chime unless
 * the user turned "Notification sound" off (stored per user in this browser).
 * `community`: whether this person can see Community.
 */
export const NotificationsProvider = ({ community = false, children }) => {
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
    const [opened, setNotice] = useState(null) // the one open in the box (NotificationBell shows it)
    // An invitation that was answered on another page closes here too.
    const answered = opened && isOpenInvite(opened) && items.some((n) => isSameInvite(n, opened) && n.data.answer)
    const notice = answered ? null : opened
    const listed = useRef([]) // the rows of the last answer
    const tabs = useRef(null) // the other open tabs of this browser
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
    // for goals and full time, `message` for Community. Silent in a hidden tab, before the first click, with the
    // switch off, and within 2 s of the last one.
    const chime = useCallback((kind = 'soft') => {
        if (toasts.current && sound.current) playToastSound(kind)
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

    const openNotice = useCallback(
        (n) => {
            if (!n.read_at) markRead([n.id])
            setNotice(n)
        },
        [markRead],
    )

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
                    if (isNotice(n)) openNotice(n)
                    else if (n.link) navigate(n.link)
                    note.close()
                }
            } catch {
                // Some browsers only allow notifications from a service worker; the bell still works.
            }
        },
        [navigate, openNotice],
    )

    // An in-app toast while the tab is visible; returns true when the row needs no browser
    // pop-up (shown now, or already shown as a live-score toast or by an earlier delivery).
    const toastRow = useCallback(
        (n) => {
            if (!toastApi || !toasts.current || document.visibilityState !== 'visible') return false
            if (claimToast(rowToastKeys(n))) {
                toastApi.push({
                    type: n.kind === 'announcement' ? 'announcement' : 'info',
                    title: n.title,
                    message: (isNotice(n) && n.body ? brief(n.body) : n.body) || undefined,
                    duration: TOAST_MS,
                    onOpen: isNotice(n) ? () => openNotice(n) : n.link ? () => navigate(n.link) : undefined,
                })
                chime(n.kind === MENTION ? 'message' : 'soft')
            }
            return true
        },
        [toastApi, navigate, chime, openNotice],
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
                // The match is over, or its room was deleted: the invitation was taken away, so its box closes too.
                const before = listed.current
                listed.current = list
                setNotice((n) => (n?.kind === MATCH_INVITE && before.some((x) => isSameInvite(x, n)) && !list.some((x) => isSameInvite(x, n)) ? null : n))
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
    const received = useCallback(
        ({ new: row }) => {
            if (!row?.id || row.read_at) return
            const n = Object.fromEntries(ROW_FIELDS.map((k) => [k, row[k] ?? null]))
            if (newestSeen.current !== null) {
                if (n.id <= newestSeen.current) return
                newestSeen.current = n.id
                setItems((list) => (list.some((x) => x.id === n.id) ? list : [n, ...list].slice(0, LIST_SIZE)))
                setUnread((u) => u + 1)
            }
            announce(n)
        },
        [announce],
    )

    // One Realtime channel per tab for the signed-in user's own rows (RLS: own rows only).
    // Removed on sign-out, on a different user, and on unmount. While it is down, polling
    // carries on as before.
    useRealtimeChannel(
        supabase,
        userId ? `notifications:${userId}` : null,
        { event: 'INSERT', table: 'notifications', filter: `user_id=eq.${userId}` },
        received,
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

    // Answering an invitation closes it at once in the other tabs, and on other devices with their next poll.
    useEffect(() => {
        if (!community || !window.BroadcastChannel) return undefined
        const channel = new window.BroadcastChannel(INVITES_CHANNEL)
        channel.onmessage = () => load()
        tabs.current = channel
        return () => {
            tabs.current = null
            channel.close()
        }
    }, [community, load])

    const invitationAnswered = useCallback(() => {
        tabs.current?.postMessage('answered')
        return load()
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
            notice,
            openNotice,
            closeNotice: () => setNotice(null),
            invitationAnswered,
            community,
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
        [status, items, unread, load, markRead, markAllRead, remove, notice, openNotice, invitationAnswered, community, permission, wanted, setBrowserEnabled, toastsOn, setToastsEnabled, soundOn, setSoundEnabled, chime, alert, prefs],
    )

    return <NotificationsContextObject.Provider value={value}>{children}</NotificationsContextObject.Provider>
}
