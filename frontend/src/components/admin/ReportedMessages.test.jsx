// @vitest-environment jsdom
import React from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { hideProfile } from '../../services/commentsApi'
import { clearMessageReports, muteMessageAuthor, removeMessage } from '../../services/communityApi'
import ReportedMessages from './ReportedMessages'
import { asked, confirm, render } from '../../test/confirm'

vi.mock('../../services/commentsApi', () => ({ endMute: vi.fn(), hideProfile: vi.fn(), showProfile: vi.fn() }))
vi.mock('../../services/communityApi', () => ({ clearMessageReports: vi.fn(), muteMessageAuthor: vi.fn(), removeMessage: vi.fn() }))

// What ReportedComments.test.jsx checks for the panel holds here too: only what differs is tested.
const AT = '2026-12-27T09:00:00Z'
const message = (id, extra) => ({
    id, room_id: 2, room_name: 'Barça', body: `Message ${id}`, author_name: `Fan ${id}`, author_public_id: `p${id}`, author_hidden: false, author_mute: null,
    is_mine: false, reports: 1, hidden: false, first_reported_at: AT, last_reported_at: AT, ...extra,
})
const show = (messages, handlers) =>
    render(
        <MemoryRouter>
            <ReportedMessages query={{ data: { messages }, error: null, loading: false, reload: vi.fn() }} {...handlers} />
        </MemoryRouter>,
    )
const panel = () => within(screen.getByRole('region', { name: 'Reported messages' }))
const rows = () => panel().queryAllByRole('listitem')
const button = (row, name) => within(row).getByRole('button', { name })

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
})
afterEach(() => vi.restoreAllMocks())

it('shows the message, its room, its author and the number of reports', () => {
    show([message(3, { hidden: true, reports: 3 }), message(2, { reports: 2, room_id: 1, room_name: 'General' })])
    const [hidden, two] = rows()
    for (const text of ['Message 3', 'Fan 3', 'Hidden (3 reports)']) expect(within(hidden).getByText(text)).toBeTruthy()
    expect(within(hidden).getByRole('link', { name: 'Barça room →' }).getAttribute('href')).toBe('/community/2')
    expect(within(two).getByRole('link', { name: 'General room →' }).getAttribute('href')).toBe('/community/1')
    expect(within(two).getByText('2 reports')).toBeTruthy()
})

it('says when there are none', () => {
    show([])
    expect(panel().getByText('No reported messages.')).toBeTruthy()
})

it('removes one after asking, and keeps one without', async () => {
    removeMessage.mockResolvedValue(null)
    clearMessageReports.mockRejectedValue(new ApiError('Gone', 404))
    const onHandled = vi.fn()
    show([message(3), message(2)], { onHandled })
    await userEvent.click(button(rows()[0], 'Remove message by Fan 3'))
    expect(confirm.mock.calls).toEqual([['Remove this message for everyone? This can’t be undone.']])
    expect(asked.at(-1)).toMatchObject({ action: 'Remove', danger: true })
    await waitFor(() => expect(panel().getByRole('status').textContent).toBe('Message removed.'))
    await userEvent.click(button(rows()[0], 'Keep and clear reports: message by Fan 2'))
    await waitFor(() => expect(panel().getByRole('status').textContent).toBe('Message kept, reports cleared.'))
    expect([removeMessage.mock.calls, clearMessageReports.mock.calls, rows().length, onHandled.mock.calls.length]).toEqual([[[3]], [[2]], 0, 2])
})

it('mutes the author from the message, and hides the profile; not on my own', async () => {
    muteMessageAuthor.mockResolvedValue({ id: 4, muted_until: new Date(Date.now() + 24 * 3600_000).toISOString() })
    hideProfile.mockResolvedValue(null)
    const [onMuteChanged, onProfileChanged] = [vi.fn(), vi.fn()]
    show([message(3), message(2, { is_mine: true })], { onMuteChanged, onProfileChanged })
    expect(within(rows()[1]).queryByRole('button', { name: /^(Mute|Hide)/ })).toBeNull()
    await userEvent.click(button(rows()[0], 'Mute Fan 3'))
    await userEvent.click(button(rows()[0], '24 hours'))
    expect(confirm).toHaveBeenLastCalledWith('Mute Fan 3 for 24 hours? They can’t write messages or comments until then.')
    expect(muteMessageAuthor.mock.calls).toEqual([[3, 24]])
    expect(await within(rows()[0]).findByText('Muted · 24 hours left')).toBeTruthy()
    await userEvent.click(button(rows()[0], 'Hide Fan 3’s profile'))
    expect(await within(rows()[0]).findByText('Profile hidden')).toBeTruthy()
    expect([hideProfile.mock.calls, onMuteChanged.mock.calls.length, onProfileChanged.mock.calls.length]).toEqual([[['p3']], 1, 1])
})
