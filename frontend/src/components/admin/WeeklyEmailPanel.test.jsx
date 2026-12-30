// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { previewWeeklyEmail, setWeeklyEmail, testWeeklyEmail } from '../../services/dashboardApi'
import WeeklyEmailPanel from './WeeklyEmailPanel'

vi.mock('../../services/dashboardApi', () => ({ previewWeeklyEmail: vi.fn(), setWeeklyEmail: vi.fn(), testWeeklyEmail: vi.fn() }))

const DATA = { ready: true, sql: true, on: true, next: '2027-01-18', problem: null, weekly: 104, monthly: 24, unsubscribed: 3, monday: '2027-01-11', sent: 97, no_news: 7, failed: 0, unknown: 1, day: 98, most: 240 }
const changed = vi.fn()
const open = (data, query = {}) => render(<WeeklyEmailPanel query={{ data, error: null, reload: vi.fn(), ...query }} onChanged={changed} />).container

const proto = window.HTMLDialogElement.prototype
beforeEach(() => {
    vi.resetAllMocks()
    proto.showModal = function showModal() {
        this.open = true
    }
    proto.close = function close() {
        if (!this.open) return
        this.open = false
        this.dispatchEvent(new Event('close'))
    }
})
afterEach(() => {
    cleanup()
    delete proto.showModal
    delete proto.close
})

it('shows the next date and the numbers', () => {
    const page = open(DATA)
    expect(page.textContent).toContain('Next: Monday 18 January, 08:00 where each person is')
    for (const words of ['Get it128104 weekly, 24 monthly', 'Last Monday97 sent7 had no news, 0 failed, 1 unknown', 'Unsubscribed3in the last 30 days', 'Emails in 24 hours98 of 24060 more stay free for sign-ups', 'If more than 240 are due, the rest go out on the next days, until Friday.'])
        expect(page.textContent).toContain(words)
    expect(screen.getByRole('switch', { name: 'Weekly email' }).getAttribute('aria-checked')).toBe('true')
})

it('without the key, or before that is known, there is nothing', () => {
    expect(open({ ready: false }).textContent).toBe('')
    expect(open(null).textContent).toBe('')
    expect(open(null, { error: new Error('down') }).textContent).toContain('Couldn\'t load the weekly email')
})

it('before the SQL was run it says so, and has no switch', () => {
    const page = open({ ready: true, sql: false, on: false, problem: null, next: '2027-01-18', file: 'backend/supabase_weekly_email.sql' })
    expect(page.textContent).toContain('Not ready: run backend/supabase_weekly_email.sql in Supabase.')
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
})

it('says why it stopped', () => {
    open({ ...DATA, problem: { text: 'Brevo blocks this server’s IP address.', until: '2027-01-12T04:00:00Z' } })
    expect(screen.getByRole('alert').textContent).toMatch(/^Brevo blocks this server’s IP address\. It tries again /)
})

it('switches it on and off for everyone', async () => {
    open({ ...DATA, on: false })
    screen.getByText('Switched off: nobody is asked and nothing is sent')
    setWeeklyEmail.mockResolvedValueOnce({ on: true })
    await userEvent.click(screen.getByRole('switch'))
    expect(setWeeklyEmail.mock.calls).toEqual([[true]])
    expect(changed).toHaveBeenCalledTimes(1)
    screen.getByText(/^Next: Monday/)
    setWeeklyEmail.mockRejectedValueOnce(new Error('Not now.'))
    await userEvent.click(screen.getByRole('switch'))
    expect(screen.getByRole('alert').textContent).toBe('Not now.')
})

it('sends a test, or says why not', async () => {
    open(DATA)
    testWeeklyEmail.mockResolvedValueOnce({ result: 'sent' }).mockRejectedValueOnce(new Error('Wait a minute between two tests.'))
    await userEvent.click(screen.getByRole('button', { name: 'Send me a test' }))
    expect(screen.getByRole('status').textContent).toBe('Sent to your own address. It should be there in a minute.')
    await userEvent.click(screen.getByRole('button', { name: 'Send me a test' }))
    expect(screen.getByRole('status').textContent).toBe('Wait a minute between two tests.')
})

it('shows the email in a frame that can run nothing, and sends nothing', async () => {
    open(DATA)
    previewWeeklyEmail.mockResolvedValueOnce({ subject: 'Barça’s week: 2–1 against Valencia', html: '<p>the email</p>' })
    await userEvent.click(screen.getByRole('button', { name: 'See the email' }))
    const box = screen.getByRole('dialog', { name: 'Barça’s week: 2–1 against Valencia' })
    const frame = within(box).getByTitle('The email')
    expect([frame.getAttribute('sandbox'), frame.getAttribute('srcdoc')]).toEqual(['', '<p>the email</p>'])
    expect(testWeeklyEmail).not.toHaveBeenCalled()
    await userEvent.click(within(box).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
})
