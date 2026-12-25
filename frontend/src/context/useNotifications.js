import { createContext, useContext } from 'react'

export const NotificationsContextObject = createContext(null)

const UNAVAILABLE = {
    status: 'unavailable',
    items: [],
    unread: 0,
    refresh: () => {},
    markRead: async () => {},
    markAllRead: async () => {},
    remove: async () => {},
    notice: null,
    openNotice: () => {},
    closeNotice: () => {},
    browser: { permission: 'unsupported', enabled: false },
    setBrowserEnabled: async () => {},
    toasts: { enabled: false },
    setToastsEnabled: () => {},
    sound: { enabled: false },
    setSoundEnabled: () => {},
    chime: () => {},
    alert: () => {},
    prefs: null,
    setPrefs: () => {},
}

export const useNotifications = () => useContext(NotificationsContextObject) ?? UNAVAILABLE
