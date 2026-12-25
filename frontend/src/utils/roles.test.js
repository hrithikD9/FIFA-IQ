import { describe, expect, it } from 'vitest'
import { isAdmin } from './roles'

describe('isAdmin', () => {
    it.each([{ role: 'admin' }, { is_admin: true }, { role: 'moderator', is_admin: true }])('%o is an admin', (meta) => {
        expect(isAdmin(meta)).toBe(true)
    })

    it.each([undefined, null, {}, { role: 'moderator' }, { role: 'Admin' }, { is_admin: false }, { provider: 'google' }])('%o is not', (meta) => {
        expect(isAdmin(meta)).toBe(false)
    })
})
