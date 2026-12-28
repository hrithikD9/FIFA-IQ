import React, { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ToastContext } from '../components/toast-context'
import { fetchDevices, removeDevice } from '../services/notificationsApi'
import { asked, currentSubscription, isBrave, isPhone, isUnfinished, mayAsk, neverAsk, onTurningOn, pushSupport, sync, thisDevice, turningOn, turnOff as off, turnOn as on, wasOn } from '../utils/push'
import { PushDeviceContextObject } from './usePushDevice'

/** Why it couldn't be turned on, for a person. */
const problem = (error) => {
    if (!error.refused) return error.status ? error.message : 'The server didn’t answer. Your next visit tries again by itself.'
    return isBrave()
        ? 'Brave refused. Open brave://settings/privacy, turn on “Use Google services for push messaging”, restart Brave and try again.'
        : 'This browser refused to turn notifications on. Reload the page and try again, or use another browser.'
}

/**
 * Whether this browser gets notifications while the site is closed, and the person's other devices. Asks the server only if this device was
 * on before, or when someone needs to know (`load`). Mount it with key={userId}.
 *
 *   support  pushSupport()        info    the server's answer, null until then       id      this device's in the list, null: off
 *   active   it is on, and notifications come: the page's own browser pop-ups aren't needed
 *   settled  it is known whether it is on here: until then `id` can still change by itself
 *   turning  it is being turned on right now, wherever that was started
 */
export const PushDeviceProvider = ({ userId, children }) => {
    const toastApi = useContext(ToastContext)
    const [support, setSupport] = useState(pushSupport)
    const [info, setInfo] = useState(null)
    const [error, setError] = useState(null)
    const [id, setId] = useState(null)
    const [settled, setSettled] = useState(false)
    const turning = useSyncExternalStore(onTurningOn, () => Boolean(turningOn(userId)))

    const load = useCallback(async () => {
        try {
            const answer = await fetchDevices()
            setInfo(answer)
            setError(null)
            return answer
        } catch (failure) {
            setError(failure)
            return null
        }
    }, [])

    /** How turning it on went. `failure`: see turnOn. */
    const say = useCallback(
        (failure) => {
            if (failure) toastApi?.error('Couldn’t turn notifications on', failure)
            else if (pushSupport() === 'blocked') toastApi?.error('Notifications are blocked', 'You can allow them in your browser’s settings for this site.')
            else toastApi?.success('Notifications are on for this device', 'You can change that in the notification settings.')
        },
        [toastApi],
    )

    useEffect(() => {
        if (!userId) return undefined
        let gone = false
        const start = async () => {
            const running = turningOn(userId)
            if (running) {
                // It was started before the frame of the page was built again.
                const mine = await running
                if (gone) return
                setId(mine)
                await load()
                return
            }
            if (!thisDevice() && !wasOn(userId) && !(await currentSubscription())) return
            const answer = await load()
            if (!answer || gone) return
            const unfinished = isUnfinished(userId)
            const mine = await sync(userId, answer).catch((failure) => {
                if (unfinished && !failure.dropped) say(problem(failure))
                throw failure
            })
            if (unfinished && mine !== null) say(null)
            if (gone) return
            setId(mine)
            if (mine !== null && !answer.devices.some((d) => d.id === mine)) await load() // it has a new row
        }
        start()
            .catch(() => {}) // the next visit tries again
            .finally(() => gone || setSettled(true))
        return () => {
            gone = true
        }
    }, [userId, load, say])

    // The permission can be changed in the browser's settings, in another tab.
    useEffect(() => {
        const look = () => setSupport(pushSupport())
        window.addEventListener('focus', look)
        document.addEventListener('visibilitychange', look)
        return () => {
            window.removeEventListener('focus', look)
            document.removeEventListener('visibilitychange', look)
        }
    }, [])

    /** After a tap: the browser asks now. `onAllowed`: it has got a yes. Returns null, what went wrong in words, or false: turned off again meanwhile. */
    const turnOn = useCallback(async (onAllowed) => {
        const answer = await window.Notification.requestPermission()
        setSupport(pushSupport())
        if (answer === 'denied') return null // the setting explains it
        if (answer !== 'granted') return 'Your browser asked and got no answer. Try again and choose “Allow”.'
        onAllowed?.()
        const key = (info ?? (await load()))?.key
        if (!key) return 'The server didn’t answer. Please try again.'
        try {
            setId(await on(userId, key))
        } catch (failure) {
            return failure.dropped ? false : problem(failure)
        }
        await load()
        return null
    }, [userId, info, load])

    /** `byHand`: not because its address has gone. */
    const turnOff = useCallback(
        async (byHand = true) => {
            await off()
            if (byHand) neverAsk(userId)
            setId(null)
            await load()
        },
        [userId, load],
    )

    const remove = useCallback(
        async (device) => {
            if (device === id) return turnOff()
            await removeDevice(device)
            return load()
        },
        [id, turnOff, load],
    )

    /** The same as turnOn, with a toast that it goes on in the background, and one that says how it went. */
    const turnOnAndSay = useCallback(
        async (onAllowed) => {
            let toast = null
            const failure = await turnOn(() => {
                onAllowed?.()
                toast = toastApi.info('Turning on notifications…', 'You can carry on. This can take a moment.')
            })
            if (toast !== null) toastApi.dismiss(toast)
            if (failure !== false) say(failure)
        },
        [turnOn, toastApi, say],
    )

    /** After "Notify me", if this device is off and it can work. */
    const offer = useCallback(async () => {
        if (id !== null || turning || pushSupport() !== 'ok' || !toastApi || !mayAsk(userId)) return
        const answer = info ?? (await load())
        if (!answer?.key || !answer.on || !mayAsk(userId)) return
        asked(userId)
        toastApi.push({
            type: 'info',
            title: `Get this on ${isPhone() ? 'your phone' : 'this device'}, even when the site is closed?`,
            duration: 0,
            action: { label: 'Turn on', onClick: () => turnOnAndSay() },
            quietAction: { label: 'Not now', onClick: () => {} },
        })
    }, [userId, id, turning, info, load, toastApi, turnOnAndSay])

    const value = useMemo(
        () => ({ support, info, error, id, active: id !== null && support === 'ok' && info?.on !== false, settled, turning, load, turnOn, turnOnAndSay, turnOff, remove, offer }),
        [support, info, error, id, settled, turning, load, turnOn, turnOnAndSay, turnOff, remove, offer],
    )
    return <PushDeviceContextObject.Provider value={value}>{children}</PushDeviceContextObject.Provider>
}
