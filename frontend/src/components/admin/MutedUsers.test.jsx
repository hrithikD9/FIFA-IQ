// @vitest-environment jsdom
import React from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { changeMute, endMute } from '../../services/commentsApi'
import { localDateTime } from '../../utils/time'
import MutedUsers from './MutedUsers'
import { asked, confirm, render } from '../../test/confirm'

vi.mock('../../services/commentsApi', () => ({ changeMute: vi.fn(), endMute: vi.fn(), muteAuthor: vi.fn() }))

const inHours = (n) => new Date(Date.now() + n * 3_600_000).toISOString()
const mute = (id, extra = {}) => ({ id, name: `Fan ${id}`, created_at: inHours(-1), muted_until: inHours(20), ...extra })
const query = (mutes, extra = {}) => ({ data: { mutes }, error: null, loading: false, reload: vi.fn(), ...extra })
const panel = () => within(screen.getByRole('region', { name: 'Muted users' }))
const rows = () => panel().queryAllByRole('listitem')
const button = (name) => panel().getByRole('button', { name })
const lines = (li) => [...li.querySelectorAll('p')].map((p) => p.textContent)

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('Muted users', () => {
    it('shows who is muted, how long still and until when, and the email only when the server sends it', () => {
        const [one, two] = [mute(1), mute(2, { email: 'two@x.io', muted_until: inHours(100) })]
        render(<MutedUsers query={query([one, two])} />)
        expect(lines(rows()[0])).toEqual(['Fan 1', `20 hours left · Muted until ${localDateTime(one.muted_until)}`])
        expect(lines(rows()[1])).toEqual(['Fan 2 (two@x.io)', `4 days left · Muted until ${localDateTime(two.muted_until)}`])
        expect(within(rows()[0]).getAllByRole('button').map((b) => b.textContent)).toEqual(['Unmute', 'Change time'])
        expect(button('Unmute Fan 1').className).toContain('text-fi-win!')
    })

    it('says when there are none', () => {
        render(<MutedUsers query={query([])} />)
        expect(panel().getByText('Nobody is muted.')).toBeTruthy()
    })

    it('mentions Community only to those who can see it', () => {
        const { rerender } = render(<MutedUsers query={query([])} />)
        expect(panel().getByText('They can’t post or edit comments until the mute ends')).toBeTruthy()
        rerender(<MutedUsers query={query([])} community />)
        expect(panel().getByText('They can’t post or edit comments, or write messages in Community, until the mute ends')).toBeTruthy()
    })

    it('counts down, and a mute that ends by itself goes away', async () => {
        vi.useFakeTimers()
        render(<MutedUsers query={query([mute(1, { muted_until: new Date(Date.now() + 90_000).toISOString() })])} />)
        expect(rows()[0].textContent).toContain('2 minutes left')
        await act(async () => vi.advanceTimersByTime(60_000))
        expect(rows()[0].textContent).toContain('1 minute left')
        await act(async () => vi.advanceTimersByTime(60_000))
        expect(panel().getByText('Nobody is muted.')).toBeTruthy()
    })

    it('unmutes with one click, and focus stays in the panel', async () => {
        endMute.mockResolvedValue(null)
        const onChanged = vi.fn()
        render(<MutedUsers query={query([mute(1), mute(2)])} onChanged={onChanged} />)
        await userEvent.click(button('Unmute Fan 1'))
        await waitFor(() => expect(rows()).toHaveLength(1))
        expect(endMute.mock.calls).toEqual([[1]])
        expect(confirm).not.toHaveBeenCalled()
        expect(panel().getByText('Fan 2')).toBeTruthy()
        expect(panel().getByRole('status').textContent).toBe('Fan 1 can comment again.')
        expect(onChanged).toHaveBeenCalledTimes(1)
        expect(document.activeElement).not.toBe(document.body)
    })

    it.each([['1 hour', 1], ['24 hours', 24], ['7 days', 168]])('"Change time" to %s, after asking', async (label, hours) => {
        const until = inHours(hours)
        changeMute.mockResolvedValue({ id: 1, muted_until: until })
        confirm.mockReturnValueOnce(false)
        const onChanged = vi.fn()
        render(<MutedUsers query={query([mute(1, { email: 'one@x.io' })])} onChanged={onChanged} />)
        await userEvent.click(button('Change time for Fan 1'))
        const choices = panel().getByRole('group', { name: 'Change Fan 1’s mute to' })
        expect(within(choices).getAllByRole('button').map((b) => b.textContent)).toEqual(['1 hour', '24 hours', '7 days'])
        await userEvent.click(button(label))
        expect(confirm).toHaveBeenCalledWith(`Change Fan 1’s mute to ${label} from now? This replaces the time it has left.`)
        expect(asked.at(-1)).toMatchObject({ action: 'Change mute' })
        expect(asked.at(-1).danger).toBeFalsy()
        expect(changeMute).not.toHaveBeenCalled()
        await userEvent.click(button(label))
        expect(changeMute.mock.calls).toEqual([[1, hours]])
        expect(lines(rows()[0])).toEqual(['Fan 1 (one@x.io)', `${label} left · Muted until ${localDateTime(until)}`])
        expect(panel().getByRole('status').textContent).toBe(`Fan 1 is muted for ${label}.`)
        expect(document.activeElement).toBe(button('Change time for Fan 1'))
        expect([onChanged.mock.calls.length, panel().queryByRole('group')]).toEqual([1, null])
    })

    it('newer data wins over a change made here', async () => {
        endMute.mockResolvedValue(null)
        const view = render(<MutedUsers query={query([mute(1)])} />)
        await userEvent.click(button('Unmute Fan 1'))
        expect(await panel().findByText('Nobody is muted.')).toBeTruthy()
        view.rerender(<MutedUsers query={query([mute(1, { muted_until: inHours(3) })])} />) // muted again by someone else
        expect(rows()[0].textContent).toContain('3 hours left')
    })

    it('drops a mute that is over already', async () => {
        endMute.mockRejectedValue(new ApiError('Over', 404, { detail: 'That mute is already over.' }))
        render(<MutedUsers query={query([mute(1)])} />)
        await userEvent.click(button('Unmute Fan 1'))
        expect(await panel().findByText('Nobody is muted.')).toBeTruthy()
    })

    it('keeps the row and says why when it fails', async () => {
        const busy = new ApiError('Busy', 503, { detail: 'Comments are unavailable.' })
        endMute.mockRejectedValue(busy)
        changeMute.mockRejectedValue(busy)
        const onChanged = vi.fn()
        render(<MutedUsers query={query([mute(1)])} onChanged={onChanged} />)
        await userEvent.click(button('Unmute Fan 1'))
        expect((await panel().findByRole('alert')).textContent).toBe('Comments are unavailable.')
        await userEvent.click(button('Change time for Fan 1'))
        expect(panel().queryByRole('alert')).toBeNull()
        await userEvent.click(button('1 hour'))
        expect((await panel().findByRole('alert')).textContent).toBe('Comments are unavailable.')
        expect(rows()[0].textContent).toContain('20 hours left')
        expect(onChanged).not.toHaveBeenCalled()
    })

    it('offers another try when loading failed', async () => {
        const failed = query(null, { data: null, error: new Error('Comments are unavailable.') })
        render(<MutedUsers query={failed} />)
        await userEvent.click(panel().getByRole('button', { name: /Try again/ }))
        expect(failed.reload).toHaveBeenCalled()
    })
})
