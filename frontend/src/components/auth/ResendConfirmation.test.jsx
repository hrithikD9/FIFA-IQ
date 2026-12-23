// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContextObject } from '../../context/useAuth'
import { resetResendCooldown } from '../../utils/resendCooldown'
import ResendConfirmation from './ResendConfirmation'

const renderResend = (resendConfirmation, email = 'fan@club.com') =>
    render(
        <AuthContextObject.Provider value={{ resendConfirmation }}>
            <ResendConfirmation email={email} />
        </AuthContextObject.Provider>,
    )

// Lets the awaited resend call settle under fake timers.
const flush = () => act(async () => {})

describe('ResendConfirmation', () => {
    beforeEach(resetResendCooldown)
    afterEach(() => vi.useRealTimers())

    it('counts down 60 seconds on screen after sending, then allows another email', async () => {
        vi.useFakeTimers()
        const resendConfirmation = vi.fn().mockResolvedValue({ error: null })
        renderResend(resendConfirmation)

        fireEvent.click(screen.getByRole('button', { name: 'Resend confirmation email' }))
        await flush()
        expect(resendConfirmation).toHaveBeenCalledOnce()
        expect(screen.getByRole('button').textContent).toBe('Resend in 60s')
        expect(screen.getByRole('button').disabled).toBe(true)

        act(() => vi.advanceTimersByTime(1000))
        expect(screen.getByRole('button').textContent).toBe('Resend in 59s')

        for (let i = 0; i < 59; i += 1) act(() => vi.advanceTimersByTime(1000))
        expect(screen.getByRole('button').textContent).toBe('Resend confirmation email')
        expect(screen.getByRole('button').disabled).toBe(false)
    })

    it('starts the wait on a rate limit, with a plain message', async () => {
        const resendConfirmation = vi.fn().mockResolvedValue({
            error: { status: 429, code: 'over_email_send_rate_limit', message: 'For security purposes, you can only request this after 52 seconds.' },
        })
        renderResend(resendConfirmation)
        fireEvent.click(screen.getByRole('button'))
        await flush()
        expect(screen.getByText('Please wait a minute before asking for another email.')).toBeTruthy()
        expect(screen.queryByText(/security purposes/)).toBeNull()
        expect(screen.getByRole('button').textContent).toBe('Resend in 60s')
    })

    it('lets the user try again straight away after a send failure', async () => {
        const resendConfirmation = vi.fn().mockResolvedValue({ error: { status: 500, message: 'Error sending confirmation email' } })
        renderResend(resendConfirmation)
        fireEvent.click(screen.getByRole('button'))
        await flush()
        expect(screen.getByText(/couldn’t send the email just now/)).toBeTruthy()
        expect(screen.getByRole('button').disabled).toBe(false)
    })

    it('does not call Supabase without a valid email', async () => {
        const resendConfirmation = vi.fn()
        renderResend(resendConfirmation, 'not-an-email')
        fireEvent.click(screen.getByRole('button'))
        await flush()
        expect(resendConfirmation).not.toHaveBeenCalled()
        expect(screen.getByText('Enter your email address first.')).toBeTruthy()
    })

    it('keeps the wait for that address when it is removed and shown again', async () => {
        vi.useFakeTimers()
        const resendConfirmation = vi.fn().mockResolvedValue({ error: null })
        const first = renderResend(resendConfirmation)
        fireEvent.click(screen.getByRole('button'))
        await flush()
        first.unmount()
        vi.advanceTimersByTime(20_000)

        const second = renderResend(resendConfirmation, ' Fan@Club.com ') // the same address
        expect(screen.getByRole('button').textContent).toBe('Resend in 40s')
        expect(screen.getByRole('button').disabled).toBe(true)
        second.unmount()

        const other = renderResend(resendConfirmation, 'other@club.com')
        expect(screen.getByRole('button').disabled).toBe(false)
        other.unmount()

        vi.advanceTimersByTime(40_000)
        renderResend(resendConfirmation)
        expect(screen.getByRole('button').textContent).toBe('Resend confirmation email')
    })
})
