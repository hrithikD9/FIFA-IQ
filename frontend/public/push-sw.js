/*
 * Notifications on phones and computers: the part of the service worker that shows them and opens them. pwa.config.js puts it into the one that
 * Workbox makes, which does everything else. What arrives is written in backend/app/services/push_sender.py:
 * { id, kind, title, body, tag, link, icon, kickoff }, already decrypted by the browser.
 */
const SITE_ICON = '/pwa-192x192.png'
const ONE_COLOUR = '/push-badge.png' // Android's status bar uses only its shape
const PICTURES = { goal: '/goal-push.png', red_card: '/red-push.png' }
const ANSWER_MS = 700

const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })

/** Safari takes a device off when a notification that arrives isn't shown, even with the site open. */
const mustShow = async () => {
    const { host } = new URL((await self.registration.pushManager.getSubscription())?.endpoint ?? 'https://none')
    return host.endsWith('.push.apple.com')
}

const text = (message) => {
    if (!message.kickoff) return message.body
    const time = new Date(message.kickoff).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) // on this device's clock
    return [message.body, time].filter(Boolean).join(' · ')
}

const show = (message, more = {}) =>
    self.registration.showNotification(message.title, {
        body: text(message),
        icon: message.icon ?? SITE_ICON,
        badge: ONE_COLOUR,
        ...(PICTURES[message.kind] && { image: PICTURES[message.kind] }),
        tag: message.tag, // takes the place of the one before with the same tag,
        renotify: true, // with sound again
        vibrate: [120, 60, 120],
        data: message,
        ...more,
    })

const arrived = async (message) => {
    const before = await self.registration.getNotifications({ tag: message.tag })
    const open = message.kind !== 'test' && (await windows()).some((w) => w.visibilityState === 'visible')
    if (open) {
        // The page shows it itself. What is still there about this match would now be wrong.
        if (await mustShow()) await show(message, { silent: true, renotify: false, vibrate: undefined })
        for (const old of await self.registration.getNotifications({ tag: message.tag })) old.close()
        return
    }
    // The network can turn two around: the newer one stays.
    const newer = before.find((old) => old.data?.id > message.id)
    await (newer ? show(newer.data, { silent: true, renotify: false, vibrate: undefined }) : show(message))
}

self.addEventListener('push', (event) => {
    let message
    try {
        message = event.data.json()
    } catch {
        message = { title: 'FIFA-IQ', body: 'You have a new notification.', tag: 'other', link: '/notifications' }
    }
    event.waitUntil(arrived(message))
})

/** Asks an open page to go there. False if it has no answer: a page without the app's menu, or one that still loads. */
const goThere = (page, path, id) =>
    new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel()
        port1.onmessage = () => resolve(true)
        setTimeout(() => resolve(false), ANSWER_MS)
        page.postMessage({ type: 'fifa-iq-open', path, id }, [port2])
    })

const open = async ({ id, link }) => {
    let url = new URL(link, self.location.origin)
    if (url.origin !== self.location.origin) url = new URL('/notifications', self.location.origin)
    if (id) url.searchParams.set('notification', id) // the page marks it as read, or opens its box: see NotificationsContext.jsx
    const all = await windows()
    const page = all.find((w) => w.visibilityState === 'visible') ?? all[0]
    if (!page) return self.clients.openWindow(url.href)
    try {
        await page.focus()
        if (!(await goThere(page, url.pathname + url.search + url.hash, id))) await page.navigate(url.href)
    } catch {
        return self.clients.openWindow(url.href) // some browsers don't let us change a window that was there before us
    }
}

self.addEventListener('notificationclick', (event) => {
    event.notification.close()
    event.waitUntil(open(event.notification.data))
})
