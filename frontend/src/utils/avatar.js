/**
 * Profile photos: which photo to show, upload checks and the square crop.
 * Mirrors backend/app/services/profiles.py: an uploaded photo is used only if its
 * link points into the user's own folder of this project's avatars bucket
 * (user_metadata can be edited by its owner, so the link is checked when shown).
 */

export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024
export const AVATAR_SIZE = 512
export const ZOOM_RANGE = [1, 3]

const projectUrl = () => String(import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '')

/** Public link prefix of a user's own avatar folder. */
export const avatarFolderUrl = (userId) => `${projectUrl()}/storage/v1/object/public/avatars/${userId}/`

/** The uploaded photo, only if it lives in this user's own folder; otherwise null. */
export const customAvatar = (userId, meta) => {
    const url = meta?.custom_avatar_url
    if (typeof url !== 'string' || !userId) return null
    const prefix = avatarFolderUrl(userId)
    const rest = url.slice(prefix.length)
    const file = rest.split('?')[0]
    if (!url.startsWith(prefix) || !file || file.includes('/') || rest.includes('..') || /["'<>\s\\]/.test(url)) return null
    return url
}

/** Photo to show: uploaded, then the sign-in provider's (https only), else null (initials). */
export const avatarFor = (userId, meta) => {
    const provider = meta?.avatar_url ?? meta?.picture
    return customAvatar(userId, meta) ?? (typeof provider === 'string' && provider.startsWith('https://') ? provider : null)
}

/** Why a chosen file can't be used, or '' if it can. */
export const avatarFileError = (file) => {
    if (!file) return 'Choose a photo.'
    if (!AVATAR_TYPES.includes(file.type)) return 'Use a JPEG, PNG or WebP photo.'
    if (file.size > AVATAR_MAX_BYTES) return 'That photo is over 5 MB. Choose a smaller one.'
    return ''
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi)

/**
 * The square of the image to keep, in image pixels. `zoom` 1 = the largest square
 * that fits; `cx`/`cy` = the square's centre, kept inside the image.
 */
export const cropSquare = (width, height, zoom, cx = width / 2, cy = height / 2) => {
    const size = Math.min(width, height) / clamp(zoom, ...ZOOM_RANGE)
    const x = clamp(cx, size / 2, width - size / 2) - size / 2
    const y = clamp(cy, size / 2, height - size / 2) - size / 2
    return { x, y, size }
}
