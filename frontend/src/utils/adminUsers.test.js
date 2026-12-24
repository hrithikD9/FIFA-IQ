import { describe, expect, it } from 'vitest'
import { nextSort, pageOf, providerLabel, searchUsers, sortUsers } from './adminUsers'

const users = [
    { id: 'a', full_name: 'Zoe', email: 'zoe@x.io', role: 'user', provider: 'google', created_at: '2026-11-01T00:00:00Z', last_sign_in_at: null, prediction_count: 2 },
    { id: 'b', full_name: null, email: 'anon@x.io', role: 'admin', provider: 'email', created_at: '2026-12-01T00:00:00Z', last_sign_in_at: '2026-12-10T00:00:00Z', prediction_count: 9 },
    { id: 'c', full_name: 'Ana', email: 'ana@x.io', role: 'moderator', provider: null, created_at: '2026-10-01T00:00:00Z', last_sign_in_at: '2026-12-12T00:00:00Z', prediction_count: 2 },
]
const ids = (rows) => rows.map((u) => u.id).join('')

describe('admin users helpers', () => {
    it('searches name and email, case-insensitively', () => {
        expect(ids(searchUsers(users, '  AN'))).toBe('bc') // "anon@…" and "Ana"
        expect(ids(searchUsers(users, 'zoe@'))).toBe('a')
        expect(searchUsers(users, '')).toBe(users)
    })

    it('sorts each way and keeps missing values last', () => {
        expect(ids(sortUsers(users, { key: 'name', dir: 'asc' }))).toBe('cba') // ana, anon@x.io, zoe
        expect(ids(sortUsers(users, { key: 'last_sign_in', dir: 'desc' }))).toBe('cba')
        expect(ids(sortUsers(users, { key: 'last_sign_in', dir: 'asc' }))).toBe('bca')
        expect(ids(sortUsers(users, { key: 'predictions', dir: 'desc' }))).toBe('bac') // ties keep their order
        expect(ids(sortUsers(users, { key: 'role', dir: 'asc' }))).toBe('bca') // admin, moderator, user
        expect(ids(sortUsers(users, { key: 'provider', dir: 'asc' }))).toBe('bac') // "—" (none) last
    })

    it('flips direction on the same column and starts dates and numbers descending', () => {
        expect(nextSort({ key: 'name', dir: 'asc' }, 'name')).toEqual({ key: 'name', dir: 'desc' })
        expect(nextSort({ key: 'name', dir: 'asc' }, 'predictions')).toEqual({ key: 'predictions', dir: 'desc' })
        expect(nextSort({ key: 'joined', dir: 'desc' }, 'role')).toEqual({ key: 'role', dir: 'asc' })
    })

    it('pages 25 at a time and clamps the page number', () => {
        const many = Array.from({ length: 60 }, (_, i) => ({ id: i }))
        expect(pageOf(many, 1)).toMatchObject({ page: 1, pages: 3, from: 1, to: 25 })
        expect(pageOf(many, 3).rows).toHaveLength(10)
        expect(pageOf(many, 9)).toMatchObject({ page: 3, from: 51, to: 60 })
        expect(pageOf([], 1)).toMatchObject({ page: 1, pages: 1, from: 0, to: 0 })
    })

    it('labels sign-in providers', () => {
        expect([providerLabel('google'), providerLabel('email'), providerLabel(null), providerLabel('github')]).toEqual(['Google', 'Email', '—', 'github'])
    })
})
