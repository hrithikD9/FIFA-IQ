// @vitest-environment jsdom
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import OfflineBanner from './OfflineBanner'

const goOnline = (online) => {
    Object.defineProperty(window.navigator, 'onLine', { value: online, configurable: true })
    act(() => window.dispatchEvent(new Event(online ? 'online' : 'offline')))
}

afterEach(() => {
    delete window.navigator.onLine
})

describe('OfflineBanner', () => {
    it('appears while offline and goes away when the connection is back', () => {
        render(<OfflineBanner />)
        expect(screen.queryByText(/You're offline/)).toBeNull()
        goOnline(false)
        expect(screen.getByRole('status').textContent).toMatch(/You're offline/)
        goOnline(true)
        expect(screen.queryByText(/You're offline/)).toBeNull()
    })
})
