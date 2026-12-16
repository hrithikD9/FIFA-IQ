// @vitest-environment jsdom
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listenForInstall } from '../../utils/installPrompt'
import InstallApp from './InstallApp'

const realUserAgent = navigator.userAgent
const setUserAgent = (ua) => Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })

/** The browser saying "this site can be installed". */
const offerInstall = () => {
    const event = new Event('beforeinstallprompt', { cancelable: true })
    event.prompt = vi.fn(async () => {})
    act(() => window.dispatchEvent(event))
    return event
}

let stop
beforeEach(() => {
    stop = listenForInstall(window)
})
afterEach(() => {
    stop()
    setUserAgent(realUserAgent)
})

describe('InstallApp', () => {
    it('shows nothing where the browser cannot install the app', () => {
        const { container } = render(<InstallApp />)
        expect(container.innerHTML).toBe('')
    })

    it('shows "Install app" once the browser offers it, and opens the browser prompt', async () => {
        render(<InstallApp />)
        const event = offerInstall()
        expect(event.defaultPrevented).toBe(true) // our button instead of the browser's mini-infobar
        await userEvent.click(screen.getByRole('button', { name: 'Install app' }))
        expect(event.prompt).toHaveBeenCalledOnce()
        expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull() // a prompt works only once
    })

    it('hides the button once the app is installed', () => {
        render(<InstallApp />)
        offerInstall()
        expect(screen.getByRole('button', { name: 'Install app' })).toBeTruthy()
        act(() => window.dispatchEvent(new Event('appinstalled')))
        expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull()
    })

    it('on iPhone explains Share → Add to Home Screen instead', () => {
        setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148')
        render(<InstallApp />)
        expect(screen.getByText(/Add to Home Screen/)).toBeTruthy()
        expect(screen.queryByRole('button')).toBeNull()
    })

    it('shows nothing inside the installed app', () => {
        setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148')
        Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true })
        const { container } = render(<InstallApp />)
        expect(container.innerHTML).toBe('')
        delete window.navigator.standalone
    })
})
