import { describe, expect, it } from 'vitest'
import { avatarFileError, avatarFor, cropSquare, customAvatar } from './avatar'

// Tests run with VITE_SUPABASE_URL=http://localhost:54321 (vite.config.js test.env).
const FOLDER = 'http://localhost:54321/storage/v1/object/public/avatars'
const OWN = `${FOLDER}/u1/avatar.webp?v=1734000000`
const GOOGLE = 'https://lh3.googleusercontent.com/a/photo'

describe('profile photo priority', () => {
    const google = { provider: 'google', providers: ['google'] }

    it('shows the uploaded photo, then Google’s, then initials (null)', () => {
        expect(avatarFor('u1', { custom_avatar_url: OWN, avatar_url: GOOGLE }, google)).toBe(OWN)
        expect(avatarFor('u1', { avatar_url: GOOGLE }, google)).toBe(GOOGLE)
        expect(avatarFor('u1', { picture: GOOGLE }, google)).toBe(GOOGLE)
        expect(avatarFor('u1', {}, google)).toBeNull()
    })

    it('uses a provider photo only when Google sign-in set it', () => {
        expect(avatarFor('u1', { avatar_url: GOOGLE }, { provider: 'email', providers: ['email', 'google'] })).toBe(GOOGLE)
        expect(avatarFor('u1', { avatar_url: GOOGLE }, { provider: 'email', providers: ['email'] })).toBeNull() // typed in
        expect(avatarFor('u1', { avatar_url: GOOGLE }, undefined)).toBeNull()
        for (const url of [
            'https://evil.example/me.png',
            'http://lh3.googleusercontent.com/a/x',
            'https://lh3.googleusercontent.com.evil.example/a/x',
            'https://lh3.googleusercontent.com@evil.example/a/x',
            'https://googleusercontent.com/a/x',
            'not a url',
        ]) {
            expect(avatarFor('u1', { avatar_url: url }, google)).toBeNull()
        }
    })

    it('uses an uploaded photo only from the user’s own folder', () => {
        for (const url of [
            `${FOLDER}/u2/avatar.webp`, // someone else's
            'https://evil.example/avatars/u1/avatar.webp',
            `${FOLDER}/u1/../u2/avatar.webp`,
            `${FOLDER}/u1/nested/avatar.webp`,
            `${FOLDER}/u1/`,
            `${FOLDER}/u1/a.webp" onerror="x`,
            42,
        ]) {
            expect(customAvatar('u1', { custom_avatar_url: url })).toBeNull()
            expect(avatarFor('u1', { custom_avatar_url: url, avatar_url: GOOGLE }, google)).toBe(GOOGLE)
        }
        expect(customAvatar('u1', { custom_avatar_url: OWN })).toBe(OWN)
    })

    it('shows the backend’s copy, whose link doesn’t name the user, once there is one', () => {
        const photo = { file: 'shown/abc123' }
        expect(avatarFor('u1', { custom_avatar_url: OWN, avatar_url: GOOGLE }, { ...google, photo })).toBe(`${FOLDER}/shown/abc123`)
        expect(customAvatar('u1', {}, { photo })).toBe(`${FOLDER}/shown/abc123`) // the upload is deleted after a week
        expect(customAvatar('u1', { photo })).toBeNull() // user_metadata is the user's own to change
    })
})

describe('photo checks and crop', () => {
    const file = (type, size = 1000) => ({ type, size })

    it('accepts only JPEG, PNG or WebP up to 5 MB', () => {
        expect(avatarFileError(file('image/jpeg'))).toBe('')
        expect(avatarFileError(file('image/png'))).toBe('')
        expect(avatarFileError(file('image/webp', 5 * 1024 * 1024))).toBe('')
        expect(avatarFileError(file('image/svg+xml'))).toBe('Use a JPEG, PNG or WebP photo.')
        expect(avatarFileError(file('image/gif'))).toBe('Use a JPEG, PNG or WebP photo.')
        expect(avatarFileError(file('image/png', 5 * 1024 * 1024 + 1))).toMatch(/over 5 MB/)
        expect(avatarFileError(null)).toBe('Choose a photo.')
    })

    it('keeps a square inside the photo at any zoom and position', () => {
        expect(cropSquare(1200, 800, 1)).toEqual({ x: 200, y: 0, size: 800 })
        expect(cropSquare(1200, 800, 2)).toEqual({ x: 400, y: 200, size: 400 })
        expect(cropSquare(1200, 800, 2, 0, 0)).toEqual({ x: 0, y: 0, size: 400 }) // pushed back inside
        expect(cropSquare(1200, 800, 2, 5000, 5000)).toEqual({ x: 800, y: 400, size: 400 })
        expect(cropSquare(1200, 800, 10)).toEqual(cropSquare(1200, 800, 3)) // zoom capped
    })
})
