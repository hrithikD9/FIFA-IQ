// @vitest-environment jsdom
import React from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { endMute } from '../../services/commentsApi'
import { localDateTime } from '../../utils/time'
import MutedUsers from './MutedUsers'

vi.mock('../../services/commentsApi', () => ({ endMute: vi.fn() }))

const UNTIL = '2026-12-26T09:00:00Z'
const mute = (id, extra = {}) => ({ id, name: `Fan ${id}`, created_at: '2026-12-25T09:00:00Z', muted_until: UNTIL, ...extra })
const query = (mutes, extra = {}) => ({ data: { mutes }, error: null, loading: false, reload: vi.fn(), ...extra })
const panel = () => within(screen.getByRole('region', { name: 'Muted users' }))
const rows = () => panel().queryAllByRole('listitem')
const end = (n) => panel().getByRole('button', { name: `End mute of Fan ${n}` })

beforeEach(() => vi.resetAllMocks())

describe('Muted users', () => {
    it('shows who is muted until when, and the email only when the server sends it', () => {
        render(<MutedUsers query={query([mute(1), mute(2, { email: 'two@x.io' })])} />)
        const [one, two] = rows().map((li) => [...li.querySelectorAll('p')].map((p) => p.textContent))
        expect(one).toEqual(['Fan 1', `Muted until ${localDateTime(UNTIL)}`])
        expect(two[0]).toBe('Fan 2 (two@x.io)')
    })

    it('says when there are none', () => {
        render(<MutedUsers query={query([])} />)
        expect(panel().getByText('Nobody is muted.')).toBeTruthy()
    })

    it('ends a mute, and focus stays in the panel', async () => {
        endMute.mockResolvedValue(null)
        const onEnded = vi.fn()
        render(<MutedUsers query={query([mute(1), mute(2)])} onEnded={onEnded} />)
        await userEvent.click(end(1))
        await waitFor(() => expect(rows()).toHaveLength(1))
        expect(endMute.mock.calls).toEqual([[1]])
        expect(panel().getByText('Fan 2')).toBeTruthy()
        expect(panel().getByRole('status').textContent).toBe('Fan 1 can comment again.')
        expect(onEnded).toHaveBeenCalledTimes(1)
        expect(document.activeElement).not.toBe(document.body)
    })

    it('drops a mute that is over already', async () => {
        endMute.mockRejectedValue(new ApiError('Over', 404, { detail: 'That mute is already over.' }))
        render(<MutedUsers query={query([mute(1)])} />)
        await userEvent.click(end(1))
        expect(await panel().findByText('Nobody is muted.')).toBeTruthy()
    })

    it('keeps the row and says why when it fails', async () => {
        endMute.mockRejectedValue(new ApiError('Busy', 503, { detail: 'Comments are unavailable.' }))
        const onEnded = vi.fn()
        render(<MutedUsers query={query([mute(1)])} onEnded={onEnded} />)
        await userEvent.click(end(1))
        expect((await panel().findByRole('alert')).textContent).toBe('Comments are unavailable.')
        expect(end(1).disabled).toBe(false)
        expect(onEnded).not.toHaveBeenCalled()
    })

    it('offers another try when loading failed', async () => {
        const failed = query(null, { data: null, error: new Error('Comments are unavailable.') })
        render(<MutedUsers query={failed} />)
        await userEvent.click(panel().getByRole('button', { name: /Try again/ }))
        expect(failed.reload).toHaveBeenCalled()
    })
})
