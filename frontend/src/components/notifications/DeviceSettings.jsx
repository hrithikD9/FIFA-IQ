import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Send, Smartphone } from 'lucide-react'
import { usePushDevice } from '../../context/usePushDevice'
import { testDevice } from '../../services/notificationsApi'
import { SMALL_BUTTON } from '../../utils/comments'
import { isIos, isStandalone } from '../../utils/installPrompt'
import LocalTime from '../admin/LocalTime'
import { Button, Skeleton, Switch } from '../football/ui'

/** Why it can't be switched on here, and what to do about it. */
const WhyNot = ({ why }) => {
    if (why === 'install') {
        return (
            <>
                <p>On an iPhone or iPad this only works from the home screen. Add FIFA-IQ to it first:</p>
                <ol className="ml-4 flex list-decimal flex-col gap-1">
                    <li>Open this page in Safari and tap the Share button.</li>
                    <li>Choose “Add to Home Screen”.</li>
                    <li>Open FIFA-IQ from the home screen, come back here and turn this on.</li>
                </ol>
            </>
        )
    }
    if (why === 'blocked') {
        return isIos() ? (
            <p>Notifications are blocked. Open the Settings app of your {/iPhone/.test(navigator.userAgent) ? 'iPhone' : 'iPad'}, then Notifications, FIFA-IQ, and allow them. Then come back here.</p>
        ) : (
            <p>Notifications are blocked for this site. Tap the icon to the left of the address, open the site’s permissions, allow notifications and reload the page.</p>
        )
    }
    if (why === 'unsupported') {
        return isIos() && isStandalone() ? (
            <p>This needs iOS or iPadOS 16.4 or later. Update your device to use it.</p>
        ) : (
            <p>This browser can’t do this. Use a current version of Chrome, Edge, Firefox or Safari, and not a private window.</p>
        )
    }
    return <p>Phone notifications aren’t ready yet. The bell and the pop-ups on this page work as always.</p>
}

const Devices = ({ devices, mine, onRemove, busy }) => (
    <div className="mt-1 flex flex-col gap-2 border-t border-fi-border/70 pt-3">
        <h3 className="text-xs font-semibold text-fi-strong">Your devices</h3>
        <ul className="flex flex-col gap-3">
            {devices.map((d) => (
                <li key={d.id} className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 text-xs text-fi-muted">
                        <span className="block text-sm text-fi-text">
                            {d.device}
                            {d.id === mine && <span className="text-fi-muted"> (this device)</span>}
                        </span>
                        Added <LocalTime iso={d.created_at} dateOnly />
                        {d.last_ok_at && (
                            <>
                                {' · last used '}
                                <LocalTime iso={d.last_ok_at} dateOnly />
                            </>
                        )}
                    </span>
                    <Button onClick={() => onRemove(d.id)} disabled={busy} aria-label={`Remove ${d.device}${d.id === mine ? ', this device' : ''}`} className={SMALL_BUTTON}>
                        Remove
                    </Button>
                </li>
            ))}
        </ul>
    </div>
)

const TURNING_ON = 'Turning on… This can take a moment.'

/** Notifications while the site is closed: on or off for this device, a test (`canTest`: moderators and admins), and the person's devices. */
const DeviceSettings = ({ canTest = false }) => {
    const { support, info, error, id, turning, load, turnOn, turnOff, remove } = usePushDevice()
    const [busy, setBusy] = useState(false)
    const [said, setSaid] = useState(null) // { text, bad }
    const [switching, setSwitching] = useState(null) // what is said meanwhile: the browser first signs up with its push service

    useEffect(() => {
        load()
    }, [load])

    const run = async (act, done = null) => {
        setBusy(true)
        setSaid(null)
        try {
            const failure = await act()
            if (typeof failure === 'string') setSaid({ text: failure, bad: true })
            else if (done) setSaid({ text: done })
        } catch (failure) {
            setSaid({ text: failure?.message || 'That didn’t work. Please try again.', bad: true })
        } finally {
            setBusy(false)
            setSwitching(null)
        }
    }

    const test = async () => {
        try {
            await testDevice(id)
        } catch (failure) {
            if (failure.status === 410) await turnOff(false) // its address has gone: on again gives it a new one
            throw failure
        }
    }

    const why = support !== 'ok' ? support : info && !info.key ? 'not ready' : null
    const on = id !== null && !why
    const working = switching ?? (turning ? TURNING_ON : null)

    return (
        <section aria-label="Notifications on this device" className="flex flex-col gap-2 rounded-xl border border-fi-border/70 bg-fi-inset p-4">
            <div className="flex items-center gap-3">
                <Smartphone className="size-5 shrink-0 text-fi-accent" aria-hidden="true" />
                <span className="min-w-0 flex-1 text-sm font-semibold text-fi-strong">Notifications on this device</span>
                <Switch checked={on} onChange={(to) => (setSwitching(to ? TURNING_ON : 'Turning off…'), run(to ? turnOn : turnOff))} label="Notifications on this device" disabled={busy || turning || Boolean(why) || !info} />
            </div>
            <div className="flex flex-col gap-2 text-xs leading-relaxed text-fi-muted">
                {why ? (
                    <WhyNot why={why} />
                ) : (
                    <p>
                        {on ? 'On, also when FIFA-IQ is closed. While you have it open you get the pop-ups on the page instead.' : 'Get them on this phone or computer even when FIFA-IQ is closed. Your browser will ask for permission.'}{' '}
                        See our <Link to="/privacy" className="font-semibold text-fi-link hover:text-fi-accent-light">privacy policy</Link>.
                    </p>
                )}
                {info?.key && !info.on && <p className="text-fi-draw">Notifications on devices are switched off for everyone at the moment.</p>}
            </div>
            {!info && !error && <Skeleton className="h-8" />}
            {!info && error && (
                <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-fi-loss">
                    Couldn’t load your devices.
                    <Button onClick={load} className={SMALL_BUTTON}>
                        Try again
                    </Button>
                </p>
            )}
            {on && canTest && (
                <Button onClick={() => (setSwitching('Sending…'), run(test, 'Sent. It should be here in a few seconds.'))} disabled={busy} className="mt-1 min-h-9! self-start px-3! text-xs!">
                    <Send className="size-4" aria-hidden="true" /> Send a test
                </Button>
            )}
            <p role="status" className={`text-sm empty:hidden ${working ? 'text-fi-text' : said?.bad ? 'text-fi-loss' : 'text-fi-win'}`}>
                {working ?? said?.text}
            </p>
            {info?.devices.length > 0 && <Devices devices={info.devices} mine={id} busy={busy} onRemove={(device) => run(async () => void (await remove(device)))} />}
        </section>
    )
}

export default DeviceSettings
