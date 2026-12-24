import { authenticatedFetch } from './api'
import { supabase } from './supabaseClient'

// Your profile (backend/app/routers/profile.py) and photo uploads (Supabase Storage).

export const fetchProfile = (signal) => authenticatedFetch('/profile/', { signal })

/** { role, can_moderate }: your role ("admin", "moderator" or "user") and whether you may moderate comments. */
export const fetchRole = (signal) => authenticatedFetch('/profile/role', { signal })

/** Save only the fields given; the server validates them again. */
export const updateProfile = (changes) => authenticatedFetch('/profile/', { method: 'PATCH', body: JSON.stringify(changes) })

export const removeAvatar = () => authenticatedFetch('/profile/avatar', { method: 'DELETE' })

export const deleteAccount = () => authenticatedFetch('/profile/', { method: 'DELETE', body: JSON.stringify({ confirm: 'DELETE' }) })

/**
 * Upload the cropped photo to avatars/<user id>/ (storage policies allow only your
 * own folder) and return its public link with ?v=<time> so browsers fetch the new one.
 * XMLHttpRequest rather than fetch, for upload progress (0–1).
 */
export const uploadAvatar = async ({ userId, blob, onProgress }) => {
    const { data } = await supabase.auth.getSession()
    const token = data?.session?.access_token
    if (!token) throw new Error('Sign in again to change your photo.')
    const base = String(import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '')
    const path = `${userId}/avatar.${blob.type === 'image/webp' ? 'webp' : 'png'}`
    await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('POST', `${base}/storage/v1/object/avatars/${path}`)
        xhr.setRequestHeader('Authorization', `Bearer ${token}`)
        xhr.setRequestHeader('apikey', import.meta.env.VITE_SUPABASE_ANON_KEY ?? '')
        xhr.setRequestHeader('x-upsert', 'true')
        xhr.setRequestHeader('Content-Type', blob.type)
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
        xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) return resolve()
            let message = 'Upload failed. Please try again.'
            try {
                message = JSON.parse(xhr.responseText)?.message || message
            } catch {
                // keep the generic message
            }
            reject(new Error(message))
        }
        xhr.onerror = () => reject(new Error('Upload failed: check your connection and try again.'))
        xhr.send(blob)
    })
    return `${base}/storage/v1/object/public/avatars/${path}?v=${Date.now()}`
}
