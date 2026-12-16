import { afterEach, describe, expect, it, vi } from 'vitest'
import { uploadAvatar } from './profileApi'
import { supabase } from './supabaseClient'
import { customAvatar } from '../utils/avatar'

// Stands in for Supabase Storage: accepts the upload and records where it went.
const uploads = []
class StorageXhr {
    upload = {}
    open(method, url) {
        this.request = { method, url, headers: {} }
    }
    setRequestHeader(name, value) {
        this.request.headers[name] = value
    }
    send(body) {
        uploads.push({ ...this.request, body })
        this.status = 200
        this.onload()
    }
}

afterEach(() => {
    uploads.length = 0
    vi.useRealTimers()
})

describe('uploadAvatar', () => {
    it('replaces the file and returns a link with a new version each time', async () => {
        vi.stubGlobal('XMLHttpRequest', StorageXhr)
        supabase.auth.getSession.mockResolvedValueOnce({ data: { session: { access_token: 'token' } } })
        supabase.auth.getSession.mockResolvedValueOnce({ data: { session: { access_token: 'token' } } })
        vi.useFakeTimers({ now: 1000 })
        const blob = new Blob(['x'], { type: 'image/webp' })

        const first = await uploadAvatar({ userId: 'u1', blob })
        vi.setSystemTime(2000)
        const second = await uploadAvatar({ userId: 'u1', blob })

        expect(uploads.map((u) => [u.method, u.url.replace(/^.*\/storage/, '/storage'), u.headers['x-upsert']])).toEqual([
            ['POST', '/storage/v1/object/avatars/u1/avatar.webp', 'true'],
            ['POST', '/storage/v1/object/avatars/u1/avatar.webp', 'true'],
        ])
        expect(first).toMatch(/\/storage\/v1\/object\/public\/avatars\/u1\/avatar\.webp\?v=1000$/)
        expect(second).toMatch(/\?v=2000$/) // same file, new link: browsers and the CDN fetch it again
        expect(customAvatar('u1', { custom_avatar_url: second })).toBe(second) // accepted as the user's own photo
    })
})
