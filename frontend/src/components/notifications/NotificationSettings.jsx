import React, { useEffect, useState } from 'react'
import { BellRing, MessageSquare, Send, Volume2 } from 'lucide-react'
import { Button, Card, ErrorState, Eyebrow, Skeleton, Switch } from '../football/ui'
import { useNotifications } from '../../context/useNotifications'
import { usePushDevice } from '../../context/usePushDevice'
import { useApi } from '../../hooks/useApi'
import { useRole } from '../../hooks/useRole'
import { fetchNotificationPrefs, sendTestNotification, updateNotificationPrefs } from '../../services/notificationsApi'
import { COMMUNITY_PREFS, KIND_META, PREF_KINDS } from '../../utils/notifications'
import DeviceSettings from './DeviceSettings'
import WeeklyEmailSettings from './WeeklyEmailSettings'

const BROWSER_NOTES = {
    unsupported: 'This browser doesn’t support notification pop-ups.',
    denied: 'Pop-ups are blocked for this site. Allow notifications in your browser’s site settings, then turn this on again.',
    default: 'Your browser will ask for permission.',
    granted: 'Shown while FIFA-IQ is open in a tab, even in the background.',
}

/** Notification types on/off, browser pop-ups and, for moderators and admins, a test notification. Used on /notifications and /profile. */
const NotificationSettings = ({ id = 'settings' }) => {
    const { browser, setBrowserEnabled, toasts, setToastsEnabled, sound, setSoundEnabled, refresh, setPrefs: sharePrefs, community } = useNotifications()
    const { active: pushed } = usePushDevice()
    const canTest = Boolean(useRole().data?.can_moderate) // the server refuses it for everyone else
    const prefsQuery = useApi('notification-prefs', (signal) => fetchNotificationPrefs(signal))
    const [prefs, setPrefs] = useState(null)
    const [saveError, setSaveError] = useState('')
    const [testState, setTestState] = useState('idle')
    const loaded = prefsQuery.data?.prefs
    const current = prefs ?? loaded

    // The live-score toasts follow what is loaded and saved here, without a reload.
    useEffect(() => {
        if (loaded) sharePrefs(loaded)
    }, [loaded, sharePrefs])

    const toggle = async (kind, on) => {
        const before = current
        setPrefs({ ...current, [kind]: on })
        setSaveError('')
        try {
            const body = await updateNotificationPrefs({ [kind]: on })
            setPrefs(body.prefs)
            sharePrefs(body.prefs)
        } catch (err) {
            setPrefs(before)
            setSaveError(err?.message || 'Couldn’t save. Please try again.')
        }
    }

    const sendTest = async () => {
        setTestState('sending')
        try {
            await sendTestNotification()
            await refresh()
            setTestState('sent')
        } catch {
            setTestState('failed')
        }
    }

    return (
        <Card id={id} className="flex scroll-mt-24 flex-col gap-5 p-5">
            <div>
                <h2 className="font-display text-lg font-semibold text-fi-strong">Notification settings</h2>
                <p className="text-[13px] text-fi-muted">For the clubs, national teams and players you follow.</p>
            </div>

            <DeviceSettings canTest={canTest} />

            <WeeklyEmailSettings />

            <section aria-label="Pop-up notifications" data-tour="notifications-popups" className="flex flex-col gap-2 rounded-xl border border-fi-border/70 bg-fi-inset p-4">
                <div className="flex items-center gap-3">
                    <MessageSquare className="size-5 shrink-0 text-fi-accent" aria-hidden="true" />
                    <span className="min-w-0 flex-1 text-sm font-semibold text-fi-strong">Pop-up notifications</span>
                    <Switch checked={toasts.enabled} onChange={setToastsEnabled} label="Pop-up notifications" />
                </div>
                <p className="text-xs leading-relaxed text-fi-muted">
                    Small pop-ups in this tab while FIFA-IQ is open: new notifications, and kick-offs, goals and full-time scores
                    in matches of teams you follow. Saved for this browser.
                </p>
                {toasts.enabled && (
                    <div className="mt-1 flex items-center gap-3 border-t border-fi-border/70 pt-3">
                        <Volume2 className="size-5 shrink-0 text-fi-accent" aria-hidden="true" />
                        <span className="min-w-0 flex-1 text-sm font-semibold text-fi-strong">Notification sound</span>
                        <Switch checked={sound.enabled} onChange={setSoundEnabled} label="Notification sound" />
                    </div>
                )}
            </section>

            <section aria-label="Browser pop-ups" data-tour="notifications-browser" className="flex flex-col gap-2 rounded-xl border border-fi-border/70 bg-fi-inset p-4">
                <div className="flex items-center gap-3">
                    <BellRing className="size-5 shrink-0 text-fi-accent" aria-hidden="true" />
                    <span className="min-w-0 flex-1 text-sm font-semibold text-fi-strong">Browser pop-ups</span>
                    <Switch
                        checked={browser.enabled && !pushed}
                        onChange={setBrowserEnabled}
                        label="Browser pop-ups"
                        disabled={pushed || browser.permission === 'unsupported' || browser.permission === 'denied'}
                    />
                </div>
                <p className="text-xs leading-relaxed text-fi-muted">{pushed ? 'Not needed while “Notifications on this device” is on: you would get everything twice.' : (BROWSER_NOTES[browser.permission] ?? BROWSER_NOTES.default)}</p>
            </section>

            <section aria-label="Notification types" className="flex flex-col gap-1">
                <Eyebrow className="mb-1" data-tour="notifications-types">Notify me about</Eyebrow>
                {prefsQuery.error && !current ? (
                    <ErrorState error={prefsQuery.error} onRetry={prefsQuery.reload} />
                ) : !current ? (
                    <Skeleton className="h-64" />
                ) : (
                    [...PREF_KINDS, ...(community ? COMMUNITY_PREFS : [])].map((kind) => {
                        const meta = KIND_META[kind]
                        return (
                            <div key={kind} className="flex items-center gap-3 py-2">
                                <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${meta.tone}`}>
                                    <meta.icon className="size-4" aria-hidden="true" />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="block text-sm font-semibold text-fi-strong">{meta.label}</span>
                                    <span className="block text-xs text-fi-muted">{meta.hint}</span>
                                </span>
                                <Switch checked={Boolean(current[kind])} onChange={(on) => toggle(kind, on)} label={meta.label} />
                            </div>
                        )
                    })
                )}
                {saveError && (
                    <p role="alert" className="text-sm text-fi-loss">
                        {saveError}
                    </p>
                )}
            </section>

            {canTest && (
                <div className="flex flex-wrap items-center gap-3 border-t border-fi-border pt-4">
                    <Button onClick={sendTest} disabled={testState === 'sending'}>
                        <Send className="size-4" aria-hidden="true" /> Send a test notification
                    </Button>
                    {testState === 'sent' && <span className="text-sm text-fi-win">Sent: check the bell.</span>}
                    {testState === 'failed' && <span className="text-sm text-fi-loss">Couldn’t send. Try again.</span>}
                </div>
            )}
        </Card>
    )
}

export default NotificationSettings
