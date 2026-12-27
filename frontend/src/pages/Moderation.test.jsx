// @vitest-environment jsdom
import React from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { AuthContextObject } from '../context/useAuth'
import { ApiError } from '../services/api'
import { changeMute, clearCommentReports, endMute, fetchHiddenProfiles, fetchMutes, fetchReportedComments, hideProfile, muteAuthor, showProfile } from '../services/commentsApi'
import { clearMessageReports, fetchReportedMessages } from '../services/communityApi'
import { fetchRole } from '../services/profileApi'
import { confirm, render } from '../test/confirm'

// The real routes, with the pages around /moderation replaced.
vi.mock('../components/shell/AppShell', async () => {
    const { Outlet } = await import('react-router-dom')
    return { default: () => <Outlet /> }
})
vi.mock('./Login', () => ({ default: () => <p>login page</p> }))
vi.mock('./AdminDashboard', () => ({ default: () => <p>admin page</p> }))
vi.mock('./UserDashboard', async () => {
    const { useLocation } = await import('react-router-dom')
    const Dashboard = () => {
        const { state } = useLocation()
        return <p>dashboard: {state?.accessDenied && state.message}</p>
    }
    return { default: Dashboard }
})
vi.mock('../services/commentsApi', () => ({
    fetchReportedComments: vi.fn(), clearCommentReports: vi.fn(), removeComment: vi.fn(), muteAuthor: vi.fn(), fetchMutes: vi.fn(), changeMute: vi.fn(), endMute: vi.fn(),
    fetchHiddenProfiles: vi.fn(), hideProfile: vi.fn(), showProfile: vi.fn(),
}))
vi.mock('../services/communityApi', () => ({ fetchReportedMessages: vi.fn(), clearMessageReports: vi.fn() }))
vi.mock('../services/profileApi', () => ({ fetchRole: vi.fn() }))

const comment = (id) => ({
    id, external_match_id: 7, parent_id: null, match: { home: 'Barça', away: 'Real Sociedad' }, body: `Comment ${id}`, author_name: `Fan ${id}`,
    reports: 1, hidden: false, first_reported_at: '2026-12-24T09:00:00Z', last_reported_at: '2026-12-24T11:30:00Z',
})
const message = (id) => ({ ...comment(id), external_match_id: undefined, body: `Message ${id}`, room_id: 2, room_name: 'Barça' })
const FAN = { id: 'u1', fullName: 'Test Fan', isAdmin: false }
const open = (user = FAN) =>
    render(
        <AuthContextObject.Provider value={{ user, isAuthenticated: Boolean(user), loading: false }}>
            <MemoryRouter initialEntries={['/moderation']}>
                <App />
            </MemoryRouter>
        </AuthContextObject.Provider>,
    )
const title = () => screen.findByRole('heading', { level: 1, name: 'Moderation' })

beforeEach(() => {
    vi.resetAllMocks()
    fetchRole.mockResolvedValue({ role: 'moderator', can_moderate: true })
    fetchReportedComments.mockResolvedValue({ comments: [comment(2), comment(1)] })
    fetchMutes.mockResolvedValue({ mutes: [] })
    fetchHiddenProfiles.mockResolvedValue({ profiles: [] })
})

describe('/moderation', () => {
    it('shows moderators the reported comments, who is muted and whose profile is hidden, and nothing else', async () => {
        open()
        expect(await title()).toBeTruthy()
        expect(await screen.findByText('Comment 2')).toBeTruthy()
        expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Reported comments', 'Muted users', 'Hidden profiles'])
        expect(fetchReportedMessages).not.toHaveBeenCalled() // they can't see Community (yet)
        expect(screen.queryByText(/messages/)).toBeNull()
    })

    it('has the reported messages too for those who can see Community, and "Refresh" loads them again', async () => {
        fetchRole.mockResolvedValue({ role: 'moderator', can_moderate: true, community: true })
        fetchReportedMessages.mockResolvedValue({ messages: [message(5)] })
        clearMessageReports.mockResolvedValue(null)
        open()
        const panel = within(await screen.findByRole('region', { name: 'Reported messages' }))
        expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Reported comments', 'Reported messages', 'Muted users', 'Hidden profiles'])
        expect(screen.getByText(/^Reported comments and Community messages, muted users/)).toBeTruthy()
        expect(screen.getByText('They can’t post or edit comments, or write messages in Community, until the mute ends')).toBeTruthy()
        await userEvent.click(await panel.findByRole('button', { name: 'Keep and clear reports: message by Fan 5' }))
        expect(clearMessageReports.mock.calls).toEqual([[5]])
        fetchReportedMessages.mockResolvedValue({ messages: [message(6)] })
        await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
        expect(await panel.findByText('Message 6')).toBeTruthy()
    })

    it('is open to admins too', async () => {
        fetchRole.mockResolvedValue({ role: 'admin', can_moderate: true })
        open({ ...FAN, isAdmin: true })
        expect(await title()).toBeTruthy()
    })

    it.each([[false], [true]])('goes by the server’s answer, not the browser’s (isAdmin: %s)', async (isAdmin) => {
        fetchRole.mockResolvedValue({ role: 'user', can_moderate: false })
        open({ ...FAN, isAdmin })
        // UserGuard sends whoever the browser takes for an admin on to /admin.
        expect(await screen.findByText(isAdmin ? 'admin page' : 'dashboard: Access Denied: Moderator privileges required.')).toBeTruthy()
        expect(fetchReportedComments).not.toHaveBeenCalled()
    })

    it('sends visitors to sign in', async () => {
        open(null)
        expect(await screen.findByText('login page')).toBeTruthy()
        expect(fetchRole).not.toHaveBeenCalled()
    })

    it('shows nothing until the server has answered, and offers another try when it can’t', async () => {
        let fail
        fetchRole.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
        open()
        expect(screen.getByText('Checking your access…')).toBeTruthy()
        expect(fetchReportedComments).not.toHaveBeenCalled()
        fail(new ApiError('Server is busy', 503))
        expect(await screen.findByText("Couldn't check your access")).toBeTruthy()
        await userEvent.click(screen.getByRole('button', { name: /Try again/ }))
        expect(await title()).toBeTruthy()
    })

    it('handles a comment, and "Refresh" loads the list again', async () => {
        clearCommentReports.mockResolvedValue(null)
        open()
        const panel = within(await screen.findByRole('region', { name: 'Reported comments' }))
        await userEvent.click(await panel.findByRole('button', { name: 'Keep and clear reports: comment by Fan 2' }))
        await waitFor(() => expect(panel.queryByText('Comment 2')).toBeNull())
        expect(clearCommentReports).toHaveBeenCalledWith(2)
        fetchReportedComments.mockResolvedValue({ comments: [comment(3)] })
        await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
        expect(await panel.findByText('Comment 3')).toBeTruthy()
    })

    it('mute, change time and unmute: both panels follow the server', async () => {
        confirm.mockReturnValue(true)
        const inHours = (n) => new Date(Date.now() + n * 3_600_000).toISOString()
        // Comments 2 and 1 are by the same person; only the server knows.
        const server = (mute) => {
            fetchReportedComments.mockResolvedValue({ comments: [2, 1].map((id) => ({ ...comment(id), author_name: 'Sam', author_mute: mute })) })
            fetchMutes.mockResolvedValue({ mutes: mute ? [{ ...mute, name: 'Sam', created_at: inHours(0) }] : [] })
            return mute
        }
        server(null)
        open()
        const muted = within(await screen.findByRole('region', { name: 'Muted users' }))
        const reported = within(screen.getByRole('region', { name: 'Reported comments' }))
        expect(await muted.findByText('Nobody is muted.')).toBeTruthy()

        const [first] = await reported.findAllByRole('button', { name: 'Mute Sam' })
        muteAuthor.mockResolvedValue(server({ id: 4, muted_until: inHours(24) }))
        await userEvent.click(first)
        await userEvent.click(reported.getByRole('button', { name: '24 hours' }))
        expect(muteAuthor.mock.calls).toEqual([[2, 24]])
        expect(await muted.findByText(/^24 hours left/)).toBeTruthy()
        await waitFor(() => expect(reported.getAllByText('Muted · 24 hours left')).toHaveLength(2))

        changeMute.mockResolvedValue(server({ id: 4, muted_until: inHours(1) }))
        await userEvent.click(muted.getByRole('button', { name: 'Change time for Sam' }))
        await userEvent.click(muted.getByRole('button', { name: '1 hour' }))
        expect(changeMute.mock.calls).toEqual([[4, 1]])
        expect(await muted.findByText(/^1 hour left/)).toBeTruthy()
        await waitFor(() => expect(reported.getAllByText('Muted · 1 hour left')).toHaveLength(2))

        server(null)
        endMute.mockResolvedValue(null)
        await userEvent.click(muted.getByRole('button', { name: 'Unmute Sam' }))
        expect(endMute.mock.calls).toEqual([[4]])
        expect(await muted.findByText('Nobody is muted.')).toBeTruthy()
        await waitFor(() => expect(reported.getAllByRole('button', { name: 'Mute Sam' })).toHaveLength(2))
    })

    it('hide and show a profile: both panels follow the server', async () => {
        confirm.mockReturnValue(true)
        // Comments 2 and 1 are by the same person; only the server knows.
        const server = (hidden) => {
            const author = { author_name: hidden ? 'Fan ab12' : 'Sam', author_public_id: 'p1', author_hidden: hidden }
            fetchReportedComments.mockResolvedValue({ comments: [2, 1].map((id) => ({ ...comment(id), ...author })) })
            fetchHiddenProfiles.mockResolvedValue({ profiles: hidden ? [{ public_id: 'p1', name: 'Sam', shown_as: 'Fan ab12', hidden_at: '2026-12-26T09:00:00Z' }] : [] })
            return null
        }
        server(false)
        open()
        const hidden = within(await screen.findByRole('region', { name: 'Hidden profiles' }))
        const reported = within(screen.getByRole('region', { name: 'Reported comments' }))
        expect(await hidden.findByText('No profile is hidden.')).toBeTruthy()

        const [first] = await reported.findAllByRole('button', { name: 'Hide Sam’s profile' })
        hideProfile.mockImplementation(async () => server(true))
        await userEvent.click(first)
        expect(hideProfile.mock.calls).toEqual([['p1']])
        await waitFor(() => expect(reported.getAllByRole('button', { name: 'Show Fan ab12’s profile again' })).toHaveLength(2))

        showProfile.mockImplementation(async () => server(false))
        await userEvent.click(await hidden.findByRole('button', { name: 'Show Sam’s profile again' }))
        expect(showProfile.mock.calls).toEqual([['p1']])
        expect(await hidden.findByText('No profile is hidden.')).toBeTruthy()
        await waitFor(() => expect(reported.getAllByRole('button', { name: 'Hide Sam’s profile' })).toHaveLength(2))
    })

    it('says so when the role was taken away meanwhile', async () => {
        fetchReportedComments.mockRejectedValue(new ApiError('Moderator privileges required.', 403))
        open()
        expect(await screen.findByText('Moderator privileges required.')).toBeTruthy()
    })
})
