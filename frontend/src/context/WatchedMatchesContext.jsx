import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ToastContext } from '../components/toast-context'
import { addMyMatch, fetchMyMatches, removeMyMatch } from '../services/notificationsApi'
import { WATCH_LIMIT, dropStored, readStored } from '../utils/watchedMatches'
import { usePushDevice } from './usePushDevice'
import { WatchedMatchesContextObject } from './useWatchedMatches'

const MOVE_PAUSE_MS = 6_000 // between two old matches: each may need one of the 10 requests a minute to the football API
const without = (list, id) => list.filter((e) => e.id !== id)
const together = (list, match) => [...without(list, match.id), match]

/**
 * The signed-in user's "Notify me" matches. They are in the account; the server sends the alerts. Mount it with key={userId}: another
 * user gets their own list.
 */
export const WatchedMatchesProvider = ({ userId, children }) => {
    const toastApi = useContext(ToastContext)
    const { offer } = usePushDevice()
    const [account, setAccount] = useState(null) // [{ id, … }]; null until the first answer
    const [loaded, setLoaded] = useState(false) // whether that answer was a list
    const [stored, setStored] = useState(() => readStored(userId)) // from before, on their way to the account
    const last = useRef(Promise.resolve())

    // One request at a time, in the order of the clicks, so that a late answer can't undo a newer click.
    const inOrder = useCallback((request) => {
        const answer = last.current.then(request)
        last.current = answer.catch(() => {})
        return answer
    }, [])

    useEffect(() => {
        if (!userId) return undefined
        let gone = false
        const load = () =>
            inOrder(() => fetchMyMatches()).then(
                (body) => {
                    if (gone) return
                    setAccount(body?.matches ?? [])
                    setLoaded(true)
                },
                () => !gone && setAccount((list) => list ?? []),
            )
        const onVisible = () => document.visibilityState === 'visible' && load() // changed on another device
        load()
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            gone = true
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [userId, inOrder])

    // The old list of this browser, once the account answers. What fails stays for the next visit.
    useEffect(() => {
        if (!loaded) return undefined
        let gone = false
        const left = () => readStored(userId)
        const move = async () => {
            for (const { id } of left()) {
                if (gone) return
                try {
                    const added = await inOrder(() => (left().some((e) => e.id === id) ? addMyMatch(id) : null)) // null: turned off meanwhile
                    if (added && !gone) setAccount((list) => together(list ?? [], added.match))
                } catch (error) {
                    if (error?.status !== 404 && error?.status !== 410) return // the list is full, or no answer. (It is over, or gone: drop it.)
                }
                const rest = dropStored(userId, id)
                if (gone) return
                setStored(rest)
                if (rest.length) await new Promise((resolve) => setTimeout(resolve, MOVE_PAUSE_MS))
            }
        }
        move()
        return () => {
            gone = true
        }
    }, [loaded, userId, inOrder])

    const watched = useMemo(() => {
        const mine = account ?? []
        return mine.length >= WATCH_LIMIT ? mine : [...mine, ...stored.filter((e) => !mine.some((m) => m.id === e.id))]
    }, [account, stored])

    const toggle = useCallback(
        (match) => {
            const { id } = match
            const refused = (error) =>
                toastApi?.push(
                    error?.status === 409
                        ? { type: 'error', title: `You can get alerts for up to ${WATCH_LIMIT} matches`, message: 'Turn one off first.' }
                        : { type: 'error', title: 'Couldn’t change the alerts for this match', message: error?.message || 'Please try again.' },
                )
            const current = watched.find((e) => e.id === id)
            if (current) {
                setStored(dropStored(userId, id))
                setAccount((list) => without(list, id))
                inOrder(() => removeMyMatch(id)).then(
                    () => setAccount((list) => without(list, id)),
                    (error) => {
                        setAccount((list) => together(list, current))
                        refused(error)
                    },
                )
            } else if (watched.length >= WATCH_LIMIT) {
                refused({ status: 409 })
            } else {
                setAccount((list) => together(list, { id }))
                inOrder(() => addMyMatch(id)).then(
                    (body) => {
                        setStored(dropStored(userId, id))
                        setAccount((list) => together(list, body.match))
                        offer()
                    },
                    (error) => {
                        setAccount((list) => without(list, id))
                        refused(error)
                    },
                )
            }
        },
        [watched, userId, inOrder, toastApi, offer],
    )

    // At full time: the server has dropped it too.
    const remove = useCallback((id) => setAccount((list) => list && without(list, id)), [])

    const value = useMemo(
        () => ({ available: Boolean(userId), ready: account !== null, watched, isWatched: (id) => watched.some((e) => e.id === id), toggle, remove }),
        [userId, account, watched, toggle, remove],
    )
    return <WatchedMatchesContextObject.Provider value={value}>{children}</WatchedMatchesContextObject.Provider>
}
