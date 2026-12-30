// @vitest-environment jsdom
import React, { StrictMode, useEffect } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import WeeklyEmail from './WeeklyEmail'

const TOKEN = 'ab'.repeat(32)
let place
let before
const Where = () => {
    const now = useLocation()
    useEffect(() => {
        place = now
    })
    return null
}
const answer = (status, body) => ({ ok: status === 200, status, json: async () => body })
beforeEach(() => {
    before = 'weekly' // what they had
    vi.stubGlobal('fetch', vi.fn(async (_, { body }) => {
        const { what } = JSON.parse(body)
        return answer(200, { frequency: what === 'back' ? before : what })
    }))
})
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})
const open = async (entry) => {
    render(
        <StrictMode>
            <MemoryRouter initialEntries={[entry]}>
                <Where />
                <Routes>
                    <Route path="/weekly-email" element={<WeeklyEmail />} />
                </Routes>
            </MemoryRouter>
        </StrictMode>,
    )
    await act(async () => {})
}
const heading = () => screen.getByRole('heading', { level: 1 }).textContent
const sent = () => fetch.mock.calls.map(([url, { method, body }]) => [new URL(url).pathname, method, JSON.parse(body)])

it('stops the email at once, without signing in, and the token is out of the address', async () => {
    await open(`/weekly-email#off=${TOKEN}`)
    expect(heading()).toBe('You won’t get this email any more')
    screen.getByText('Your account and your other notifications stay as they are.')
    expect(sent()[0]).toEqual(['/api/v1/email/link', 'POST', { token: TOKEN, what: 'off' }])
    expect(fetch.mock.calls.every(([url]) => !url.includes(TOKEN))).toBe(true)
    expect([place.pathname, place.search, place.hash]).toEqual(['/weekly-email', '', ''])
})

it.each([
    ['weekly', 'You get your club’s week on Monday mornings again.'],
    ['monthly', 'It comes on the first Monday of a month and is about the month before.'],
])('turns it back on as it was: %s', async (was, text) => {
    before = was
    await open(`/weekly-email#off=${TOKEN}`)
    await userEvent.click(screen.getByRole('button', { name: 'That was a mistake, turn it back on' }))
    expect(sent().at(-1)[2]).toEqual({ token: TOKEN, what: 'back' })
    expect(heading()).toBe('It’s back on')
    screen.getByText(text)
    expect(screen.queryByRole('button')).toBeNull()
})

it('once a month', async () => {
    await open(`/weekly-email#monthly=${TOKEN}`)
    expect(heading()).toBe('You get it once a month now')
    expect(sent()[0][2].what).toBe('monthly')
})

it('a reload still knows the link', async () => {
    await open({ pathname: '/weekly-email', state: { what: 'off', token: TOKEN } })
    expect(heading()).toBe('You won’t get this email any more')
})

it.each([
    ['without a token', '/weekly-email', 0],
    ['with something else behind #', '/weekly-email#delete=1', 0],
    ['with a wrong token', `/weekly-email#off=${TOKEN}`, 404],
])('%s: the way to the settings, and nothing about an account', async (_, entry, status) => {
    if (status) fetch.mockImplementation(async () => answer(status, { detail: 'x' }))
    await open(entry)
    expect(heading()).toBe('This link doesn’t work any more')
    expect(screen.getByRole('link').getAttribute('href')).toBe('/profile?tab=notifications')
    expect(fetch.mock.calls.length > 0).toBe(status > 0)
})

it('says when it didn’t work, and tries again', async () => {
    fetch.mockImplementation(async () => answer(503, null))
    await open(`/weekly-email#off=${TOKEN}`)
    expect(heading()).toBe('That didn’t work')
    fetch.mockImplementation(async () => answer(200, { frequency: 'off' }))
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(heading()).toBe('You won’t get this email any more')
})
