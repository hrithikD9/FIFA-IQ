import React, { useEffect, useRef, useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { Alert } from '../auth/Fields'
import { Button, PlayerAvatar } from '../football/ui'
import { useToast } from '../useToast'
import { useAuth } from '../../context/useAuth'
import { removeAvatar, updateProfile, uploadAvatar } from '../../services/profileApi'
import { AVATAR_SIZE, AVATAR_TYPES, ZOOM_RANGE, avatarFileError, cropSquare, googleAvatar } from '../../utils/avatar'

const VIEW = 256 // crop window, CSS pixels
const STEP = 0.04 // arrow keys move the crop by 4% of the image

/** The kept square, resized to AVATAR_SIZE, as WebP (PNG where the browser can't encode WebP). */
const renderSquare = (img, { x, y, size }) =>
    new Promise((resolve, reject) => {
        const canvas = document.createElement('canvas')
        canvas.width = AVATAR_SIZE
        canvas.height = AVATAR_SIZE
        const ctx = canvas.getContext('2d')
        if (!ctx) return reject(new Error('This browser can’t edit photos.'))
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(img, x, y, size, size, 0, 0, AVATAR_SIZE, AVATAR_SIZE)
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Couldn’t prepare the photo.'))), 'image/webp', 0.9)
    })

/**
 * Upload a profile photo: pick (JPEG, PNG or WebP, ≤ 5 MB), drag and zoom a square
 * crop, then save as a 512×512 image. Or remove the uploaded photo (the Google
 * photo, if any, shows again). `onDirty(true)` while a picked photo isn't saved.
 */
const AvatarEditor = ({ onDirty }) => {
    const { user, refreshUser } = useAuth()
    const toast = useToast()
    const input = useRef(null)
    const drag = useRef(null)
    const [image, setImage] = useState(null) // { img, src, width, height }
    const [zoom, setZoom] = useState(1)
    const [center, setCenter] = useState(null)
    const [error, setError] = useState('')
    const [progress, setProgress] = useState(null)
    const [removing, setRemoving] = useState(false)
    const hasCustom = Boolean(user?.customAvatarUrl)
    const busy = progress != null || removing

    useEffect(() => () => image && URL.revokeObjectURL(image.src), [image])
    useEffect(() => onDirty?.(Boolean(image)), [image, onDirty])

    const reset = () => {
        setImage(null)
        setZoom(1)
        setCenter(null)
        setProgress(null)
        if (input.current) input.current.value = ''
    }

    const choose = (file) => {
        setError('')
        const problem = avatarFileError(file)
        if (problem) return setError(problem)
        const src = URL.createObjectURL(file)
        const img = new Image()
        img.onload = () => {
            setImage({ img, src, width: img.naturalWidth, height: img.naturalHeight })
            setZoom(1)
            setCenter({ x: img.naturalWidth / 2, y: img.naturalHeight / 2 })
        }
        img.onerror = () => {
            URL.revokeObjectURL(src)
            setError('We couldn’t read that image. Try another photo.')
        }
        img.src = src
    }

    const crop = image ? cropSquare(image.width, image.height, zoom, center?.x, center?.y) : null
    const scale = crop ? VIEW / crop.size : 1

    const moveTo = (x, y) => {
        const c = cropSquare(image.width, image.height, zoom, x, y)
        setCenter({ x: c.x + c.size / 2, y: c.y + c.size / 2 })
    }

    const onPointerDown = (e) => {
        if (!crop) return
        e.currentTarget.setPointerCapture?.(e.pointerId)
        drag.current = { px: e.clientX, py: e.clientY, x: crop.x + crop.size / 2, y: crop.y + crop.size / 2 }
    }
    const onPointerMove = (e) => {
        if (!drag.current) return
        moveTo(drag.current.x - (e.clientX - drag.current.px) / scale, drag.current.y - (e.clientY - drag.current.py) / scale)
    }
    const onKeyDown = (e) => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
        if (!d || !crop) return
        e.preventDefault()
        const step = crop.size * STEP
        moveTo(crop.x + crop.size / 2 + d[0] * step, crop.y + crop.size / 2 + d[1] * step)
    }

    const save = async () => {
        setError('')
        setProgress(0)
        try {
            const blob = await renderSquare(image.img, crop)
            const url = await uploadAvatar({ userId: user.id, blob, onProgress: setProgress })
            await updateProfile({ custom_avatar_url: url })
            await refreshUser()
            reset()
            toast.success('Photo updated', 'Your new photo shows across FIFA-IQ.')
        } catch (err) {
            setProgress(null)
            setError(err?.message || 'Couldn’t save your photo. Please try again.')
        }
    }

    const remove = async () => {
        setError('')
        setRemoving(true)
        try {
            await removeAvatar()
            await refreshUser()
            toast.success('Photo removed', googleAvatar(user?.user_metadata, user?.app_metadata) ? 'Your Google photo shows again.' : 'Your initials show instead.')
        } catch (err) {
            setError(err?.message || 'Couldn’t remove your photo. Please try again.')
        } finally {
            setRemoving(false)
        }
    }

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-4">
                <PlayerAvatar name={user?.fullName || user?.email} photoUrl={user?.avatarUrl} size="lg" className="size-24! rounded-full!" />
                <div className="flex flex-col gap-2">
                    <p className="text-sm text-fi-muted">JPEG, PNG or WebP, up to 5 MB. You’ll crop it to a square.</p>
                    <div className="flex flex-wrap gap-2">
                        <Button onClick={() => input.current?.click()} disabled={busy}>
                            <ImagePlus className="size-4" aria-hidden="true" /> {hasCustom ? 'Change photo' : 'Upload photo'}
                        </Button>
                        {hasCustom && !image && (
                            <Button onClick={remove} disabled={busy}>
                                <Trash2 className="size-4" aria-hidden="true" /> {removing ? 'Removing…' : 'Remove photo'}
                            </Button>
                        )}
                    </div>
                    <input
                        ref={input}
                        type="file"
                        accept={AVATAR_TYPES.join(',')}
                        className="sr-only"
                        aria-label="Choose a profile photo"
                        tabIndex={-1}
                        onChange={(e) => choose(e.target.files?.[0])}
                    />
                </div>
            </div>

            {error && <Alert>{error}</Alert>}

            {image && crop && (
                <div className="flex flex-col gap-4 rounded-2xl border border-fi-border bg-fi-inset p-4 sm:flex-row sm:items-start">
                    <div
                        role="img"
                        tabIndex={0}
                        aria-label="Photo crop. Drag, or use the arrow keys, to move the photo."
                        onPointerDown={onPointerDown}
                        onPointerMove={onPointerMove}
                        onPointerUp={() => (drag.current = null)}
                        onPointerCancel={() => (drag.current = null)}
                        onKeyDown={onKeyDown}
                        className="relative shrink-0 cursor-move touch-none overflow-hidden rounded-full border border-fi-border bg-fi-bg focus-visible:outline-2 focus-visible:outline-fi-accent"
                        style={{ width: VIEW, height: VIEW, maxWidth: '100%' }}
                    >
                        <img
                            src={image.src}
                            alt=""
                            draggable={false}
                            className="pointer-events-none absolute max-w-none select-none"
                            style={{ width: image.width * scale, height: image.height * scale, left: -crop.x * scale, top: -crop.y * scale }}
                        />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-4">
                        <label className="flex flex-col gap-2 text-sm font-medium text-fi-text">
                            Zoom
                            <input
                                type="range"
                                min={ZOOM_RANGE[0]}
                                max={ZOOM_RANGE[1]}
                                step={0.01}
                                value={zoom}
                                disabled={busy}
                                onChange={(e) => setZoom(Number(e.target.value))}
                                className="accent-fi-accent"
                            />
                        </label>
                        {progress != null && (
                            <div className="flex flex-col gap-1.5">
                                <div
                                    role="progressbar"
                                    aria-label="Uploading photo"
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-valuenow={Math.round(progress * 100)}
                                    className="h-2 overflow-hidden rounded-full bg-fi-strong/[0.06]"
                                >
                                    <div className="h-full rounded-full bg-fi-accent transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
                                </div>
                                <p className="text-xs text-fi-muted">Uploading… {Math.round(progress * 100)}%</p>
                            </div>
                        )}
                        <div className="flex flex-wrap gap-2">
                            <Button variant="primary" onClick={save} disabled={busy}>
                                {progress != null ? 'Saving…' : 'Save photo'}
                            </Button>
                            <Button onClick={reset} disabled={busy}>
                                Cancel
                            </Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}

export default AvatarEditor
