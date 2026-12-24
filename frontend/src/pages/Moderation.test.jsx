// @vitest-environment jsdom
import React from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { AuthContextObject } from '../context/useAuth'
import { ApiError } from '../services/api'
import { clearCommentReports, endMute, fetchMutes, fetchReportedComments, muteAuthor } from '../services/commentsApi'
import { fetchRole } from '../services/profileApi'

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
    fetchReportedComments: vi.fn(), clearCommentReports: vi.fn(), removeComment: vi.fn(), muteAuthor: vi.fn(), fetchMutes: vi.fn(), endMute: vi.fn(),
}))
vi.mock('../services/profileApi', () => ({ fetchRole: vi.fn() }))

const comment = (id) => ({
    id, external_match_id: 7, parent_id: null, match: { home: 'Barça', away: 'Real Sociedad' }, body: `Comment ${id}`, author_name: `Fan ${id}`,
    reports: 1, hidden: false, first_reported_at: '2026-12-24T09:00:00Z', last_reported_at: '2026-12-24T11:30:00Z',
})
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
})

describe('/moderation', () => {
    it('shows moderators the reported comments and who is muted, and nothing else', async () => {
        open()
        expect(await title()).toBeTruthy()
        expect(await screen.findByText('Comment 2')).toBeTruthy()
        expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Reported comments', 'Muted users'])
        expect(fetchRole).toHaveBeenCalledTimes(1)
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

    it('shows someone just muted, and lets them comment again', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(true)
        muteAuthor.mockResolvedValue({ muted_until: '2026-12-26T09:00:00Z' })
        endMute.mockResolvedValue(null)
        open()
        const muted = within(await screen.findByRole('region', { name: 'Muted users' }))
        expect(await muted.findByText('Nobody is muted.')).toBeTruthy()
        fetchMutes.mockResolvedValue({ mutes: [{ id: 4, name: 'Fan 2', created_at: '2026-12-25T09:00:00Z', muted_until: '2026-12-26T09:00:00Z' }] })
        await userEvent.click(await screen.findByRole('button', { name: 'Mute Fan 2' }))
        await userEvent.click(screen.getByRole('button', { name: '24 hours' }))
        await userEvent.click(await muted.findByRole('button', { name: 'End mute of Fan 2' }))
        expect(muteAuthor.mock.calls).toEqual([[2, 24]])
        expect(endMute.mock.calls).toEqual([[4]])
        expect(await muted.findByText('Nobody is muted.')).toBeTruthy()
    })

    it('says so when the role was taken away meanwhile', async () => {
        fetchReportedComments.mockRejectedValue(new ApiError('Moderator privileges required.', 403))
        open()
        expect(await screen.findByText('Moderator privileges required.')).toBeTruthy()
    })
})
