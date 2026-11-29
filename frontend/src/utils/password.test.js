import { describe, expect, it } from 'vitest'
import { checkPassword, isStrongPassword, isValidEmail } from './password'

describe('password rules', () => {
    it('requires length, uppercase, number and symbol', () => {
        expect(isStrongPassword('Barca2026!')).toBe(true)
        expect(isStrongPassword('barca2026!')).toBe(false) // no uppercase
        expect(isStrongPassword('Barca!!!')).toBe(false) // no number
        expect(isStrongPassword('Ba1!')).toBe(false) // too short
        expect(checkPassword('Barca2026').find((r) => r.id === 'symbol').ok).toBe(false)
    })
    it('validates emails', () => {
        expect(isValidEmail(' fan@club.com ')).toBe(true)
        expect(isValidEmail('fan@club')).toBe(false)
    })
})
