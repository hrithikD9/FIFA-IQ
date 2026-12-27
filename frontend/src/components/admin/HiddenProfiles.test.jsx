// @vitest-environment jsdom
import React from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { hideProfile, showProfile } from '../../services/commentsApi'
import { localDateTime } from '../../utils/time'
import HiddenProfiles from './HiddenProfiles'
import { confirm, render } from '../../test/confirm'

vi.mock('../../services/commentsApi', () => ({ hideProfile: vi.fn(), showProfile: vi.fn() }))

const AT = '2026-12-26T09:00:00Z'
const profile = (n, extra = {}) => ({ public_id: `p${n}`, name: `Name ${n}`, shown_as: `Fan 000${n}`, hidden_at: AT, ...extra })
const query = (profiles, extra = {}) => ({ data: { profiles }, error: null, loading: false, reload: vi.fn(), ...extra })
const panel = () => within(screen.getByRole('region', { name: 'Hidden profiles' }))
const rows = () => panel().queryAllByRole('listitem')
const lines = (li) => [...li.querySelectorAll('p')].map((p) => p.textContent)
const button = (n) => panel().getByRole('button', { name: `Show Name ${n}’s profile again` })

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
})
afterEach(() => vi.restoreAllMocks())

describe('Hidden profiles', () => {
    it('shows the real and the neutral name and since when, and the email only when the server sends it', () => {
        render(<HiddenProfiles query={query([profile(1), profile(2, { email: 'two@x.io' })])} />)
        expect(rows().map(lines)).toEqual([
            ['Name 1', `“Fan 0001” on comments · Hidden since ${localDateTime(AT)}`],
            ['Name 2 (two@x.io)', `“Fan 0002” on comments · Hidden since ${localDateTime(AT)}`],
        ])
        expect(button(1).textContent).toBe('Show profile again')
        expect(button(1).className).toContain('text-fi-win!')
    })

    it('says when there are none', () => {
        render(<HiddenProfiles query={query([])} />)
        expect(panel().getByText('No profile is hidden.')).toBeTruthy()
    })

    it('shows a profile again with one click, and focus stays in the panel', async () => {
        showProfile.mockResolvedValue(null)
        const onChanged = vi.fn()
        const view = render(<HiddenProfiles query={query([profile(1), profile(2)])} onChanged={onChanged} />)
        await userEvent.click(button(1))
        await waitFor(() => expect(rows()).toHaveLength(1))
        expect(showProfile.mock.calls).toEqual([['p1']])
        expect([hideProfile.mock.calls.length, confirm.mock.calls.length, onChanged.mock.calls.length]).toEqual([0, 0, 1])
        expect(panel().getByText('Name 2')).toBeTruthy()
        expect(panel().getByRole('status').textContent).toBe('Name 1’s profile is visible again.')
        expect(document.activeElement).not.toBe(document.body)
        view.rerender(<HiddenProfiles query={query([profile(1), profile(2)])} />) // hidden again by someone else
        expect(rows()).toHaveLength(2)
    })

    it('keeps the row and says why when it fails, and sends one request at a time', async () => {
        let refuse
        showProfile.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
        const onChanged = vi.fn()
        render(<HiddenProfiles query={query([profile(1)])} onChanged={onChanged} />)
        await userEvent.click(button(1))
        await userEvent.click(button(1))
        expect(button(1).textContent).toBe('Showing…')
        expect(showProfile).toHaveBeenCalledTimes(1)
        refuse(new ApiError('Busy', 503, { detail: 'Please try again in a moment.' }))
        expect((await panel().findByRole('alert')).textContent).toBe('Please try again in a moment.')
        expect(button(1).textContent).toBe('Show profile again')
        expect(onChanged).not.toHaveBeenCalled()
    })

    it('offers another try when loading failed', async () => {
        const failed = query(null, { data: null, error: new Error('Busy') })
        render(<HiddenProfiles query={failed} />)
        await userEvent.click(panel().getByRole('button', { name: /Try again/ }))
        expect(failed.reload).toHaveBeenCalled()
    })
})
