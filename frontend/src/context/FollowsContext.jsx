import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchFollows, followEntity, unfollowEntity } from '../services/followsApi'
import { FollowsContextObject, followKey } from './useFollows'

const TOAST_MS = 4000

/**
 * Loads what the user follows once per session and keeps it in sync.
 * Follow / unfollow update the UI straight away and roll back if the request fails.
 */
export const FollowsProvider = ({ children }) => {
    const [follows, setFollows] = useState([])
    const [status, setStatus] = useState('loading')
    const [pending, setPending] = useState(() => new Set())
    const [toast, setToast] = useState('')
    const [version, setVersion] = useState(0)
    const toastTimer = useRef(null)

    useEffect(() => {
        const controller = new AbortController()
        fetchFollows(controller.signal)
            .then((body) => {
                setFollows(body?.follows ?? [])
                setStatus('ready')
            })
            .catch(() => {
                if (!controller.signal.aborted) setStatus('error')
            })
        return () => controller.abort()
    }, [version])

    useEffect(() => () => clearTimeout(toastTimer.current), [])

    const showToast = useCallback((message) => {
        setToast(message)
        clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(''), TOAST_MS)
    }, [])

    const keys = useMemo(() => new Set(follows.map((f) => followKey(f.entity_type, f.entity_id))), [follows])

    const toggle = useCallback(
        async (entity) => {
            const key = followKey(entity.entity_type, entity.entity_id)
            if (pending.has(key)) return
            const wasFollowing = keys.has(key)
            const previous = follows
            const mark = (on) =>
                setPending((s) => {
                    const next = new Set(s)
                    if (on) next.add(key)
                    else next.delete(key)
                    return next
                })

            mark(true)
            setFollows((list) =>
                wasFollowing
                    ? list.filter((f) => followKey(f.entity_type, f.entity_id) !== key)
                    : [...list, { ...entity, entity_id: Number(entity.entity_id), created_at: new Date().toISOString() }],
            )
            try {
                if (wasFollowing) {
                    await unfollowEntity(entity.entity_type, entity.entity_id)
                } else {
                    const saved = await followEntity({ meta: {}, ...entity, entity_id: Number(entity.entity_id) })
                    if (saved) setFollows((list) => list.map((f) => (followKey(f.entity_type, f.entity_id) === key ? saved : f)))
                }
            } catch (err) {
                setFollows(previous)
                showToast(err?.message || `Couldn’t ${wasFollowing ? 'unfollow' : 'follow'} ${entity.name}. Please try again.`)
            } finally {
                mark(false)
            }
        },
        [follows, keys, pending, showToast],
    )

    // Follow without toggling (e.g. a newly chosen favourite). Errors are left to the caller.
    const ensure = useCallback(
        async (entity) => {
            const key = followKey(entity.entity_type, entity.entity_id)
            if (keys.has(key)) return
            const saved = await followEntity({ meta: {}, ...entity, entity_id: Number(entity.entity_id) })
            setFollows((list) =>
                list.some((f) => followKey(f.entity_type, f.entity_id) === key) ? list : [...list, saved ?? entity],
            )
        },
        [keys],
    )

    const value = useMemo(
        () => ({
            status,
            follows,
            isFollowing: (type, id) => keys.has(followKey(type, id)),
            isPending: (type, id) => pending.has(followKey(type, id)),
            toggle,
            ensure,
            reload: () => setVersion((v) => v + 1),
        }),
        [status, follows, keys, pending, toggle, ensure],
    )

    return (
        <FollowsContextObject.Provider value={value}>
            {children}
            {toast && (
                <div
                    role="alert"
                    className="fixed right-4 z-50 max-w-sm max-sm:top-[calc(5.5rem+env(safe-area-inset-top))] max-sm:left-4 sm:bottom-4 rounded-xl border border-fi-loss/40 bg-fi-surface px-4 py-3 text-sm text-fi-text shadow-2xl"
                >
                    {toast}
                </div>
            )}
        </FollowsContextObject.Provider>
    )
}
