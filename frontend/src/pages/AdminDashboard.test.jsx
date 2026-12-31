// @vitest-environment jsdom
import React from 'react'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AdminDashboard from './AdminDashboard'
import { confirm, render } from '../test/confirm'

const api = vi.hoisted(() => ({
    fetchAdminOverview: vi.fn(),
    fetchAdminUsers: vi.fn(),
    fetchApiUsage: vi.fn(),
    fetchAdminJobs: vi.fn(),
    fetchAdminLeague: vi.fn(),
    fetchModelCheck: vi.fn(),
    fetchModelSummary: vi.fn(),
    fetchReportedComments: vi.fn(),
    fetchModerationLog: vi.fn(),
    setModerator: vi.fn(),
    setLiveAlerts: vi.fn(),
    fetchPush: vi.fn(),
    setPush: vi.fn(),
    fetchWeeklyEmailPanel: vi.fn(),
    fetchNewsPanel: vi.fn(),
    setNews: vi.fn(),
    sendAnnouncement: vi.fn(),
    clearCommentReports: vi.fn(),
    muteAuthor: vi.fn(),
    fetchMutes: vi.fn(),
    endMute: vi.fn(),
    changeMute: vi.fn(),
    fetchReportedMessages: vi.fn(),
    fetchCommunity: vi.fn(),
    fetchCommunityRequests: vi.fn(),
    setCommunityVisibility: vi.fn(),
    setRoomState: vi.fn(),
    decideRequest: vi.fn(),
    removeMessage: vi.fn(),
    fetchHiddenProfiles: vi.fn(),
    hideProfile: vi.fn(),
    showProfile: vi.fn(),
}))
vi.mock('../services/dashboardApi', () => ({
    fetchAdminOverview: api.fetchAdminOverview,
    fetchAdminUsers: api.fetchAdminUsers,
    fetchApiUsage: api.fetchApiUsage,
    fetchAdminJobs: api.fetchAdminJobs,
    fetchAdminLeague: api.fetchAdminLeague,
    fetchModerationLog: api.fetchModerationLog,
    setModerator: api.setModerator,
    setLiveAlerts: api.setLiveAlerts,
    fetchPush: api.fetchPush,
    setPush: api.setPush,
    fetchWeeklyEmailPanel: api.fetchWeeklyEmailPanel,
    fetchNewsPanel: api.fetchNewsPanel,
    setNews: api.setNews,
    sendAnnouncement: api.sendAnnouncement,
}))
vi.mock('../services/commentsApi', () => ({
    fetchReportedComments: api.fetchReportedComments,
    clearCommentReports: api.clearCommentReports,
    muteAuthor: api.muteAuthor,
    fetchMutes: api.fetchMutes,
    endMute: api.endMute,
    changeMute: api.changeMute,
    fetchHiddenProfiles: api.fetchHiddenProfiles,
    hideProfile: api.hideProfile,
    showProfile: api.showProfile,
}))
vi.mock('../services/communityApi', () => ({
    fetchReportedMessages: api.fetchReportedMessages,
    removeMessage: api.removeMessage,
    fetchCommunity: api.fetchCommunity,
    fetchCommunityRequests: api.fetchCommunityRequests,
    setCommunityVisibility: api.setCommunityVisibility,
    setRoomState: api.setRoomState,
    decideRequest: api.decideRequest,
}))
vi.mock('../services/predictionApi', () => ({ fetchModelCheck: api.fetchModelCheck }))
vi.mock('../services/publicApi', () => ({ fetchModelSummary: api.fetchModelSummary, forgetStatus: vi.fn() }))

const OVERVIEW = {
    users: { total: 30, new_7d: 2, active_7d: 5, admins: 1 },
    predictions: {
        total: 1234,
        last_7d: 40,
        predictors_7d: 6,
        daily: [
            { date: '2026-12-12', count: 3 },
            { date: '2026-12-13', count: 5 },
        ],
    },
    recent_predictions: [],
}

// 30 users: user 0 is the newest account, user 29 the oldest; user 7 has the most predictions.
const USERS = Array.from({ length: 30 }, (_, i) => ({
    id: `u${i}`,
    email: `fan${i}@x.io`,
    full_name: i === 3 ? 'Zara Ahmed' : `Fan ${i}`,
    avatar_url: null,
    role: i === 0 ? 'admin' : 'user',
    provider: i % 2 ? 'google' : 'email',
    created_at: new Date(Date.UTC(2026, 10, 30 - i)).toISOString(),
    last_sign_in_at: i === 5 ? null : '2026-12-13T08:15:00Z',
    prediction_count: i === 7 ? 1500 : i,
}))

const JOBS = {
    jobs: [
        { name: 'warmup', label: 'Cache warm-up', enabled: true, state: 'degraded', at: '2026-12-14T03:30:00Z', detail: '3 of 12 steps skipped (rate limit)' },
        { name: 'notifier', label: 'Notifier', enabled: true, state: 'ok', at: '2026-12-14T03:35:00Z', detail: '2 event(s), 4 notification(s) sent' },
        { name: 'league_refresh', label: 'League refresh', enabled: true, state: 'failed', at: '2026-12-14T03:35:00Z', detail: 'Model picks or grading failed (RuntimeError)' },
    ],
}

const LEAGUE = {
    season_start: '2026-08-01',
    round_start: '2026-12-14',
    players: 12,
    picks_this_round: 31,
    fans: { points: 40, graded: 30, per_pick: 1.33 },
    model: { points: 70, graded: 30, per_pick: 2.33 },
}

const MODEL_CHECK = {
    model: { name: 'FIFA-IQ DL', version: 'dl-1', kind: 'dl' },
    summary: { accuracy: 0.55, brier: 0.58, uniform_brier: 0.667 },
    coverage: { evaluated: 104, finished: 104 },
    competition: { name: '2026 FIFA World Cup' },
}

const GENERAL = { id: 1, kind: 'general', state: 'open', club_id: null, name: 'General', members: null, online: 0, messages_7d: 3 }
const community = (visible_to, moderators = 1, state = 'open') => ({ visible_to, people: { admins: 1, moderators, everyone: 30 }, rooms: [{ ...GENERAL, state }] })

const PUSH = {
    ready: true,
    settings: { on: true, ask: true, people: 15, minutes: 30, per_day: 7, gap: 60 },
    limits: { people: { least: 3, most: 100 }, minutes: { least: 5, most: 120 }, per_day: { least: 1, most: 20 }, gap: { least: 15, most: 720 } },
    people: 12,
    devices: 17,
    sent: 1240,
    failed: 3,
    problem: 'The push service of Mozilla took too long to answer.',
    problem_at: '2026-12-28T10:00:00Z',
}

const renderPage = () =>
    render(
        <MemoryRouter>
            <AdminDashboard />
        </MemoryRouter>,
    )

const panel = (name) => screen.getByRole('region', { name })

beforeEach(() => {
    vi.clearAllMocks()
    api.fetchAdminOverview.mockResolvedValue(OVERVIEW)
    api.fetchAdminUsers.mockResolvedValue({ users: USERS, total: USERS.length })
    api.fetchApiUsage.mockResolvedValue({ window_hours: 24, providers: [], recent_errors: [] })
    api.fetchAdminJobs.mockResolvedValue(JOBS)
    api.fetchPush.mockResolvedValue(PUSH)
    api.fetchWeeklyEmailPanel.mockResolvedValue({ ready: false })
    api.fetchNewsPanel.mockResolvedValue({ ready: false })
    api.fetchAdminLeague.mockResolvedValue(LEAGUE)
    api.fetchModelCheck.mockResolvedValue(MODEL_CHECK)
    api.fetchReportedComments.mockResolvedValue({ comments: [] })
    api.fetchModerationLog.mockResolvedValue({ entries: [] })
    api.fetchMutes.mockResolvedValue({ mutes: [] })
    api.fetchReportedMessages.mockResolvedValue({ messages: [] })
    api.fetchCommunity.mockResolvedValue(community('admins'))
    api.fetchCommunityRequests.mockResolvedValue({ requests: [] })
    api.fetchHiddenProfiles.mockResolvedValue({ profiles: [] })
    api.fetchModelSummary.mockResolvedValue({ data_up_to: '2026-12-02', evaluation: { dataset_matches: 49215 } })
})

describe('Admin dashboard', () => {
    it('shows each job state as a word, with the local time and exact UTC on hover', async () => {
        renderPage()
        const jobs = panel('Background jobs')
        expect(await within(jobs).findByText('Degraded')).toBeTruthy()
        expect(within(jobs).getByText('OK')).toBeTruthy()
        expect(within(jobs).getByText('Failed')).toBeTruthy()
        expect(within(jobs).getByText('3 of 12 steps skipped (rate limit)')).toBeTruthy()
        const time = within(jobs).getAllByText((_, el) => el?.tagName === 'TIME')[0]
        expect(time.getAttribute('dateTime')).toBe('2026-12-14T03:30:00.000Z')
        expect(time.getAttribute('title')).toBe('2026-12-14 03:30:00 UTC')
    })

    it('compares fans and the model in the league panel', async () => {
        renderPage()
        const league = panel('Fan vs AI League')
        expect(await within(league).findByText('2.33')).toBeTruthy()
        expect(within(league).getByText('1.33')).toBeTruthy()
        expect(within(league).getByText('12')).toBeTruthy()
        expect(within(league).getByText('31')).toBeTruthy()
        expect(within(league).getByText('70 points from 30 graded picks')).toBeTruthy()
    })

    it("says how fresh the model's data is", async () => {
        renderPage()
        const model = panel('Prediction model')
        expect(await within(model).findByText(/^Model data up to .*2026$/)).toBeTruthy()
        expect(within(model).getByText('49,215 international matches')).toBeTruthy()
    })

    it('pages users 25 at a time', async () => {
        renderPage()
        const users = panel('Users')
        expect(await within(users).findByText('Showing 1–25 of 30')).toBeTruthy()
        expect(within(users).getAllByRole('row')).toHaveLength(26) // header + 25
        fireEvent.click(within(users).getByRole('button', { name: /Next/ }))
        expect(within(users).getByText('Showing 26–30 of 30')).toBeTruthy()
        expect(within(users).getByText('fan29@x.io')).toBeTruthy()
        expect(within(users).getByRole('button', { name: /Next/ }).disabled).toBe(true)
    })

    it('searches users and goes back to the first page', async () => {
        renderPage()
        const users = panel('Users')
        await within(users).findByText('Showing 1–25 of 30')
        fireEvent.click(within(users).getByRole('button', { name: /Next/ }))
        fireEvent.change(within(users).getByPlaceholderText('Search name or email'), { target: { value: 'zara' } })
        expect(within(users).getByText('Showing 1–1 of 1')).toBeTruthy()
        expect(within(users).getByText('Zara Ahmed')).toBeTruthy()
        fireEvent.change(within(users).getByPlaceholderText('Search name or email'), { target: { value: 'nobody' } })
        expect(within(users).getByText('No users match “nobody”')).toBeTruthy()
    })

    it('sorts by a column and says so on the header', async () => {
        renderPage()
        const users = panel('Users')
        await within(users).findByText('Showing 1–25 of 30')
        const header = within(users).getByRole('columnheader', { name: /Predictions/ })
        expect(header.getAttribute('aria-sort')).toBe('none')
        expect(header.getAttribute('scope')).toBe('col')
        fireEvent.click(within(header).getByRole('button'))
        expect(header.getAttribute('aria-sort')).toBe('descending')
        const firstRow = within(users).getAllByRole('row')[1]
        expect(within(firstRow).getByText('fan7@x.io')).toBeTruthy()
        expect(within(firstRow).getByText('1,500')).toBeTruthy()
        expect(within(firstRow).getByText('Google')).toBeTruthy()
    })

    it('shows a retry on a failed panel and recovers', async () => {
        api.fetchAdminJobs.mockRejectedValueOnce(new Error('Job status is unavailable. Run backend/supabase_notifications.sql in Supabase.'))
        renderPage()
        const jobs = panel('Background jobs')
        expect(await within(jobs).findByText("Couldn't load job status")).toBeTruthy()
        expect(within(jobs).getByText(/supabase_notifications\.sql/)).toBeTruthy()
        fireEvent.click(within(jobs).getByRole('button', { name: /Try again/ }))
        expect(await within(jobs).findByText('Degraded')).toBeTruthy()
    })

    describe('phone notifications', () => {
        const box = () => screen.findByRole('region', { name: 'Phone notifications' })

        it('shows how many have it on, what was sent and the last problem', async () => {
            renderPage()
            const panel = await box()
            await waitFor(() => expect(panel.textContent).toContain('People with it on12'))
            expect(panel.textContent).toContain('Devices17')
            expect(panel.textContent).toContain('Sent in 24 hours1,240')
            expect(panel.textContent).toContain('Failed in 24 hours3')
            expect(panel.textContent).toContain('Last problem: The push service of Mozilla took too long to answer.')
        })

        it('switches it off for everyone, and the log loads again', async () => {
            api.setPush.mockResolvedValue({ ...PUSH.settings, on: false })
            renderPage()
            const button = await within(await box()).findByRole('switch', { name: 'Send notifications to devices' })
            expect(button.getAttribute('aria-checked')).toBe('true')
            const before = api.fetchModerationLog.mock.calls.length
            api.fetchPush.mockResolvedValue({ ...PUSH, settings: { ...PUSH.settings, on: false } })
            fireEvent.click(button)
            await waitFor(() => expect(within(screen.getByRole('region', { name: 'Phone notifications' })).getByRole('switch', { name: 'Send notifications to devices' }).getAttribute('aria-checked')).toBe('false'))
            expect(api.setPush).toHaveBeenCalledWith({ on: false })
            await waitFor(() => expect(api.fetchModerationLog.mock.calls.length).toBeGreaterThan(before))
        })

        it('has a switch of its own for the question', async () => {
            api.setPush.mockResolvedValue({ ...PUSH.settings, ask: false })
            renderPage()
            const button = (name) => within(screen.getByRole('region', { name: 'Phone notifications' })).getByRole('switch', { name })
            fireEvent.click(await within(await box()).findByRole('switch', { name: 'Ask people to turn notifications on' }))
            await waitFor(() => expect(api.setPush).toHaveBeenCalledWith({ ask: false }))
            await waitFor(() => expect(button('Ask people to turn notifications on').getAttribute('aria-checked')).toBe('false'))
            expect(button('Send notifications to devices').getAttribute('aria-checked')).toBe('true')
        })

        it('saves only the numbers that were changed, within their limits', async () => {
            api.setPush.mockResolvedValue({ ...PUSH.settings, people: 20 })
            renderPage()
            const panel = within(await box())
            const people = await panel.findByLabelText(/People who write/)
            const save = panel.getByRole('button', { name: 'Save' })
            expect(save.disabled).toBe(true)
            for (const wrong of ['2', '101', '', '1.5']) {
                fireEvent.change(people, { target: { value: wrong } })
                expect(save.disabled).toBe(true)
                expect(people.getAttribute('aria-invalid')).toBe('true')
            }
            fireEvent.change(people, { target: { value: '20' } })
            fireEvent.click(save)
            await waitFor(() => expect(api.setPush).toHaveBeenCalledWith({ people: 20 }))
            await panel.findByText('Saved.')
        })

        it('goes back if it couldn’t be saved, and says so', async () => {
            api.setPush.mockRejectedValue(new Error('Please try again.'))
            renderPage()
            const panel = within(await box())
            const button = () => panel.findByRole('switch', { name: 'Send notifications to devices' })
            fireEvent.click(await button())
            await panel.findByText('Please try again.')
            expect((await button()).getAttribute('aria-checked')).toBe('true')
        })

        it('says when the keys are missing', async () => {
            api.fetchPush.mockResolvedValue({ ...PUSH, ready: false, problem: null, problem_at: null })
            renderPage()
            const panel = within(await box())
            expect((await panel.findByRole('alert')).textContent).toContain('VAPID_PRIVATE_KEY')
            panel.getByText('No problems so far.')
        })
    })

    it('switches News on, and the panel and the log load again', async () => {
        const news = { ready: true, on: false, sources: [{ name: 'ESPN', at: null, headlines: 0, left_out: 0, zone: null, problem: null }], shown: 0, latest: [] }
        api.fetchNewsPanel.mockResolvedValue(news)
        api.setNews.mockResolvedValue({ on: true })
        await renderPage()
        const box = within(await screen.findByRole('region', { name: 'News' }))
        const logs = api.fetchModerationLog.mock.calls.length
        api.fetchNewsPanel.mockResolvedValue({ ...news, on: true })
        fireEvent.click(box.getByRole('switch'))
        expect(await box.findByText('Everyone sees it, also without an account')).toBeTruthy()
        await waitFor(() => expect(api.fetchModerationLog.mock.calls.length).toBe(logs + 1))
        expect(api.setNews).toHaveBeenCalledWith(true)
    })

    describe('the live watcher', () => {
        const watcher = (state, detail) => ({ name: 'live_watcher', label: 'Live watcher', enabled: true, state, at: '2026-12-28T20:30:00Z', detail })
        const show = async (on, job) => {
            api.fetchAdminJobs.mockResolvedValue({ jobs: [...JOBS.jobs, job], live_alerts: on })
            renderPage()
            return within(await within(panel('Background jobs')).findByText('Live watcher').then((el) => el.closest('li')))
        }

        it('shows the last look, what is live and the goals sent', async () => {
            const job = await show(true, watcher('ok', '2 matches are live. 5 goals sent in the last 24 hours.'))
            expect(job.getByText('2 matches are live. 5 goals sent in the last 24 hours.')).toBeTruthy()
            expect(job.getByText(/^Last look/).querySelector('time').getAttribute('datetime')).toBe('2026-12-28T20:30:00.000Z')
            expect(job.getByRole('switch', { name: 'Goals, red cards and countdowns' }).getAttribute('aria-checked')).toBe('true')
        })

        it('shows how API-Football does, and never a key', async () => {
            const events = { ready: true, used: 16, left: 84, reserve: 10, answer: { at: '2026-12-28T20:29:00Z', ok: true, text: '3 matches in play.' }, unmatched: ['Barça vs Real Madrid', 'Inter vs Milan'], sent: 2 }
            api.fetchAdminJobs.mockResolvedValue({ jobs: [watcher('ok', 'x')], live_alerts: true, live_events: events })
            renderPage()
            const jobs = within(panel('Background jobs'))
            const rows = async () => Object.fromEntries([...(await jobs.findByText('Requests today')).closest('dl').querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextSibling.textContent]))
            const shown = await rows()
            expect(jobs.getByText('Set up')).toBeTruthy()
            expect(shown['Requests today']).toBe('16 used, 84 left (10 stay unused)')
            expect(shown['Last answer']).toMatch(/^3 matches in play\. /)
            expect(shown['Red cards sent in 24 hours']).toBe('2')
            expect(shown['Matches not found there in 24 hours']).toBe('Barça vs Real Madrid, Inter vs Milan')
        })

        it('says what is missing without the key', async () => {
            const events = { ready: false, used: 0, left: 100, reserve: 10, answer: null, unmatched: [], sent: 0 }
            api.fetchAdminJobs.mockResolvedValue({ jobs: [watcher('ok', 'x')], live_alerts: true, live_events: events })
            renderPage()
            const jobs = within(panel('Background jobs'))
            expect(await jobs.findByText('Not set up')).toBeTruthy()
            expect(jobs.getByText(/^API_FOOTBALL_KEY isn’t set on the server/)).toBeTruthy()
            expect(jobs.getByText('None yet')).toBeTruthy()
        })

        it('its switch turns the alerts off for everyone, and the panel and the log load again', async () => {
            const job = await show(true, watcher('ok', '2 matches are live. 5 goals sent in the last 24 hours.'))
            api.setLiveAlerts.mockResolvedValue({ on: false })
            api.fetchAdminJobs.mockResolvedValue({ jobs: [watcher('off', 'Alerts for goals, red cards and countdowns are switched off for everyone.')], live_alerts: false })
            const logs = api.fetchModerationLog.mock.calls.length
            fireEvent.click(job.getByRole('switch'))
            expect(await within(panel('Background jobs')).findByText('Alerts for goals, red cards and countdowns are switched off for everyone.')).toBeTruthy()
            expect(api.setLiveAlerts).toHaveBeenCalledWith(false)
            expect(within(panel('Background jobs')).getByRole('switch').getAttribute('aria-checked')).toBe('false')
            expect(api.fetchModerationLog.mock.calls.length).toBe(logs + 1)
        })

        it('goes back if it couldn’t be saved', async () => {
            const job = await show(true, watcher('ok', 'No match is live. 0 goals sent in the last 24 hours.'))
            api.setLiveAlerts.mockRejectedValue(new Error('The alerts couldn’t be changed right now. Please try again.'))
            fireEvent.click(job.getByRole('switch'))
            expect((await job.findByRole('alert')).textContent).toContain('Please try again.')
            expect(job.getByRole('switch').getAttribute('aria-checked')).toBe('true')
        })
    })

    it('shows empty states', async () => {
        api.fetchAdminLeague.mockResolvedValue({ ...LEAGUE, players: 0, picks_this_round: 0, model: { points: 0, graded: 0, per_pick: null } })
        renderPage()
        expect(await within(panel('Fan vs AI League')).findByText('No league picks this season yet')).toBeTruthy()
        expect(await within(panel('Latest predictions')).findByText('No predictions saved yet')).toBeTruthy()
        expect(await within(panel('API monitoring')).findByText('No provider requests in the last 24 hours')).toBeTruthy()
    })

    it('has the reported comments, and "Refresh" loads them again', async () => {
        renderPage()
        const reported = panel('Reported comments')
        expect(await within(reported).findByText('No reported comments.')).toBeTruthy()
        api.fetchReportedComments.mockResolvedValue({
            comments: [{ id: 5, external_match_id: 7, match: null, body: 'New', author_name: 'Ana', reports: 1, hidden: false }],
        })
        const refresh = screen.getByRole('button', { name: 'Refresh' })
        await waitFor(() => expect(refresh.disabled).toBe(false))
        fireEvent.click(refresh)
        expect(await within(reported).findByText('New')).toBeTruthy()
    })

    it('shows a decision in the moderation log at once', async () => {
        api.fetchReportedComments.mockResolvedValue({
            comments: [{ id: 5, external_match_id: 7, match: null, body: 'Fine', author_name: 'Ana', reports: 1, hidden: false }],
        })
        api.clearCommentReports.mockResolvedValue(null)
        renderPage()
        const log = panel('Moderation log')
        expect(await within(log).findByText('Nothing in the log yet.')).toBeTruthy()
        const person = { name: 'Ada', email: 'ada@x.io' }
        api.fetchModerationLog.mockResolvedValue({
            entries: [{ id: 1, created_at: '2026-12-25T09:00:00Z', action: 'keep_comment', external_match_id: 7, comment_text: 'Fine', actor: person, target: person }],
        })
        fireEvent.click(await within(panel('Reported comments')).findByRole('button', { name: /^Keep and clear reports/ }))
        expect(await within(log).findByText(/kept a comment and cleared its reports/)).toBeTruthy()
    })

    it('has the reported messages, and a decision shows in the log at once', async () => {
        confirm.mockReturnValue(true)
        api.fetchReportedMessages.mockResolvedValue({ messages: [{ id: 9, room_id: 2, room_name: 'Barça', body: 'Rude', author_name: 'Ana', reports: 3, hidden: true }] })
        api.removeMessage.mockResolvedValue(null)
        renderPage()
        const log = panel('Moderation log')
        expect(await within(log).findByText('Nothing in the log yet.')).toBeTruthy()
        const person = { name: 'Ada', email: 'ada@x.io' }
        api.fetchModerationLog.mockResolvedValue({
            entries: [{ id: 1, created_at: '2026-12-27T09:00:00Z', action: 'remove_message', external_match_id: null, chat_message_id: 9, room_name: 'Barça', comment_text: 'Rude', actor: person, target: person }],
        })
        fireEvent.click(await within(panel('Reported messages')).findByRole('button', { name: 'Remove message by Ana' }))
        expect(await within(log).findByText(/removed a message by/)).toBeTruthy()
        expect(api.removeMessage.mock.calls).toEqual([[9]])
    })

    it('opens Community and makes a room read-only, and the log shows both at once', async () => {
        confirm.mockReturnValue(true)
        api.setCommunityVisibility.mockResolvedValue({ visible_to: 'everyone' })
        api.setRoomState.mockResolvedValue({ state: 'read_only' })
        renderPage()
        const [rooms, log] = [panel('Community'), panel('Moderation log')]
        const entry = (id, action, room_name = null) => ({ id, created_at: '2026-12-27T09:00:00Z', action, external_match_id: null, comment_text: null, room_name, actor: { name: 'Ada', email: 'ada@x.io' }, target: null })
        const everyone = await within(rooms).findByRole('radio', { name: 'Everyone' })
        api.fetchCommunity.mockResolvedValue(community('everyone'))
        api.fetchModerationLog.mockResolvedValue({ entries: [entry(1, 'community_everyone')] })
        fireEvent.click(everyone)
        expect(await within(log).findByText(/made Community visible to everyone/)).toBeTruthy()
        expect(confirm).toHaveBeenLastCalledWith('Open Community to everyone? 29 users will get access at once, 30 can see it then. Everyone with a favourite club is invited to its room, once.')

        api.fetchCommunity.mockResolvedValue(community('everyone', 1, 'read_only'))
        api.fetchModerationLog.mockResolvedValue({ entries: [entry(2, 'room_read_only', 'General'), entry(1, 'community_everyone')] })
        fireEvent.click(within(rooms).getByRole('button', { name: 'Make read-only' }))
        expect(await within(log).findByText(/made a Community room read-only/)).toBeTruthy()
        expect(await within(rooms).findByText('Read-only')).toBeTruthy()
    })

    it('shows a requested club’s new room, and the decision in the log, at once', async () => {
        confirm.mockReturnValue(true)
        api.decideRequest.mockResolvedValue({ room_id: 9 })
        const asked = { key: 'dhaka xi', name: 'Dhaka XI', other_names: [], people: 1, first_asked_at: '2026-12-26T09:00:00Z', last_asked_at: '2026-12-26T09:00:00Z' }
        api.fetchCommunity.mockResolvedValue(community('everyone'))
        api.fetchCommunityRequests.mockResolvedValue({ requests: [asked] })
        renderPage()
        const approve = await within(panel('Requested communities')).findByRole('button', { name: 'Approve Dhaka XI' })
        const loaded = community('everyone')
        api.fetchCommunity.mockResolvedValue({ ...loaded, rooms: [...loaded.rooms, { ...GENERAL, id: 9, kind: 'club', name: 'Dhaka XI', members: 0 }] })
        api.fetchCommunityRequests.mockResolvedValue({ requests: [] })
        api.fetchModerationLog.mockResolvedValue({
            entries: [{ id: 1, created_at: '2026-12-27T09:00:00Z', action: 'request_approved', external_match_id: null, comment_text: null, room_name: 'Dhaka XI', actor: { name: 'Ada', email: 'ada@x.io' }, target: null }],
        })
        fireEvent.click(approve)
        expect(await within(panel('Moderation log')).findByText(/approved the request for a Community room/)).toBeTruthy()
        expect(await within(panel('Community')).findByText('Dhaka XI')).toBeTruthy()
        expect(within(panel('Community')).getByText('DX')).toBeTruthy()
        expect(await within(panel('Requested communities')).findByText('Nobody is waiting for a room.')).toBeTruthy()
        expect(api.fetchCommunityRequests).toHaveBeenCalledTimes(2)
        expect(api.fetchReportedMessages).toHaveBeenCalledTimes(1)
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
        expect(api.fetchCommunityRequests).toHaveBeenCalledTimes(3)
    })

    it('brings new requests and reported messages by itself, and loads nothing else again', async () => {
        vi.useFakeTimers()
        try {
            renderPage()
            await act(() => vi.advanceTimersByTimeAsync(1000))
            const message = { id: 7, body: 'Bad words', author_name: 'Cat', reports: 1, hidden: false, room_id: 1, room_name: 'General', is_mine: false, author_public_id: null, author_mute: null, author_hidden: false, first_reported_at: '2026-12-26T09:00:00Z', last_reported_at: '2026-12-26T09:00:00Z' }
            api.fetchReportedMessages.mockResolvedValue({ messages: [message] })
            api.fetchCommunityRequests.mockResolvedValue({ requests: [{ key: 'dhaka xi', name: 'Dhaka XI', other_names: [], people: 1, first_asked_at: '2026-12-26T09:00:00Z', last_asked_at: '2026-12-26T09:00:00Z' }] })
            await act(() => vi.advanceTimersByTimeAsync(60_000))
            expect(within(panel('Reported messages')).getByText('Bad words')).toBeTruthy()
            expect(within(panel('Requested communities')).getByRole('heading', { name: 'Dhaka XI' })).toBeTruthy()
            // Someone else handles both: the one the admin is at stays until they go on.
            api.fetchReportedMessages.mockResolvedValue({ messages: [] })
            api.fetchCommunityRequests.mockResolvedValue({ requests: [] })
            const name = within(panel('Requested communities')).getByRole('textbox')
            name.focus()
            fireEvent.change(name, { target: { value: 'Dhaka Eleven' } })
            await act(() => vi.advanceTimersByTimeAsync(60_000))
            expect([document.activeElement, name.value]).toEqual([name, 'Dhaka Eleven'])
            expect(within(panel('Reported messages')).getByText('No reported messages.')).toBeTruthy()
            api.fetchReportedMessages.mockResolvedValue({ messages: [message] })
            await act(() => vi.advanceTimersByTimeAsync(60_000))
            const keep = within(panel('Reported messages')).getByRole('button', { name: /^Keep/ })
            keep.focus()
            api.fetchReportedMessages.mockResolvedValue({ messages: [] })
            await act(() => vi.advanceTimersByTimeAsync(60_000))
            expect(document.activeElement).toBe(keep)
            expect(within(panel('Requested communities')).getByText('Nobody is waiting for a room.')).toBeTruthy()
            const twice = Object.entries(api).filter(([, f]) => f.mock.calls.length > 1).map(([name]) => name)
            expect(twice).toEqual(['fetchReportedMessages', 'fetchCommunityRequests'])
        } finally {
            vi.useRealTimers()
        }
    })

    it('counts a new moderator among those who can see Community', async () => {
        confirm.mockReturnValue(true)
        api.setModerator.mockResolvedValue({ role: 'moderator' })
        api.fetchCommunity.mockResolvedValue(community('moderators', 1))
        renderPage()
        expect(await within(panel('Community')).findByText('Only moderators and admins can see it: 1 user.')).toBeTruthy()
        api.fetchCommunity.mockResolvedValue(community('moderators', 2))
        fireEvent.click((await within(panel('Users')).findAllByRole('button', { name: /^Make moderator/ }))[0])
        expect(await within(panel('Community')).findByText('Only moderators and admins can see it: 2 users.')).toBeTruthy()
    })

    it('shows a mute, a changed one and its end in the panels at once', async () => {
        confirm.mockReturnValue(true)
        api.fetchReportedComments.mockResolvedValue({
            comments: [{ id: 5, external_match_id: 7, match: null, body: 'Rude', author_name: 'Ana', reports: 1, hidden: false }],
        })
        const until = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString()
        api.muteAuthor.mockResolvedValue({ id: 4, muted_until: until(1) })
        api.changeMute.mockResolvedValue({ id: 4, muted_until: until(168) })
        api.endMute.mockResolvedValue(null)
        renderPage()
        const [muted, log] = [panel('Muted users'), panel('Moderation log')]
        expect(await within(muted).findByText('Nobody is muted.')).toBeTruthy()
        expect(within(muted).getByText('They can’t post or edit comments, or write messages in Community, until the mute ends')).toBeTruthy()
        const person = { name: 'Ana', email: 'ana@x.io' }
        const entry = (id, action) => ({ id, created_at: '2026-12-25T09:00:00Z', action, external_match_id: null, comment_text: null, actor: person, target: person })
        api.fetchMutes.mockResolvedValue({ mutes: [{ id: 4, name: 'Ana', email: 'ana@x.io', muted_until: until(1) }] })
        api.fetchModerationLog.mockResolvedValue({ entries: [entry(1, 'mute')] })
        fireEvent.click(await within(panel('Reported comments')).findByRole('button', { name: 'Mute Ana' }))
        fireEvent.click(screen.getByRole('button', { name: '1 hour' }))
        const end = await within(muted).findByRole('button', { name: 'Unmute Ana' })
        expect(within(muted).getByText(/ana@x\.io/)).toBeTruthy()
        expect(await within(log).findByText('muted')).toBeTruthy()

        api.fetchMutes.mockResolvedValue({ mutes: [{ id: 4, name: 'Ana', email: 'ana@x.io', muted_until: until(168) }] })
        api.fetchModerationLog.mockResolvedValue({ entries: [entry(2, 'mute'), entry(1, 'mute')] })
        fireEvent.click(within(muted).getByRole('button', { name: 'Change time for Ana' }))
        fireEvent.click(within(muted).getByRole('button', { name: '7 days' }))
        expect(await within(muted).findByText(/^7 days left/)).toBeTruthy()
        await waitFor(() => expect(within(log).getAllByText('muted')).toHaveLength(2))

        api.fetchMutes.mockResolvedValue({ mutes: [] })
        api.fetchModerationLog.mockResolvedValue({ entries: [entry(3, 'unmute'), entry(2, 'mute'), entry(1, 'mute')] })
        fireEvent.click(end)
        expect(await within(log).findByText(/ended the mute of/)).toBeTruthy()
        expect(within(muted).getByText('Nobody is muted.')).toBeTruthy()
    })

    it('hides a profile and shows it again, and the panels follow at once', async () => {
        confirm.mockReturnValue(true)
        const reported = (author_name, author_hidden) =>
            api.fetchReportedComments.mockResolvedValue({
                comments: [{ id: 5, external_match_id: 7, match: null, body: 'Rude', author_name, author_public_id: 'p1', author_hidden, reports: 1, hidden: false }],
            })
        const person = { name: 'Ana', email: 'ana@x.io' }
        const entry = (id, action) => ({ id, created_at: '2026-12-26T09:00:00Z', action, external_match_id: null, comment_text: null, actor: person, target: person })
        reported('Ana', false)
        renderPage()
        const [hidden, log] = [panel('Hidden profiles'), panel('Moderation log')]
        expect(await within(hidden).findByText('No profile is hidden.')).toBeTruthy()
        api.hideProfile.mockResolvedValue(null)
        const button = await within(panel('Reported comments')).findByRole('button', { name: 'Hide Ana’s profile' })
        reported('Fan ab12', true)
        api.fetchHiddenProfiles.mockResolvedValue({ profiles: [{ public_id: 'p1', name: 'Ana', shown_as: 'Fan ab12', email: 'ana@x.io', hidden_at: '2026-12-26T09:00:00Z' }] })
        api.fetchModerationLog.mockResolvedValue({ entries: [entry(1, 'hide_profile')] })
        fireEvent.click(button)
        const show = await within(hidden).findByRole('button', { name: 'Show Ana’s profile again' })
        expect(within(hidden).getByText(/ana@x\.io/)).toBeTruthy()
        expect(await within(log).findByText(/hid the profile of/)).toBeTruthy()

        api.showProfile.mockResolvedValue(null)
        reported('Ana', false)
        api.fetchHiddenProfiles.mockResolvedValue({ profiles: [] })
        api.fetchModerationLog.mockResolvedValue({ entries: [entry(2, 'show_profile'), entry(1, 'hide_profile')] })
        fireEvent.click(show)
        expect(await within(log).findByText(/showed the profile again of/)).toBeTruthy()
        expect(within(hidden).getByText('No profile is hidden.')).toBeTruthy()
        expect(await within(panel('Reported comments')).findByRole('button', { name: 'Hide Ana’s profile' })).toBeTruthy()
    })

    it('makes a moderator, and the log shows it at once', async () => {
        confirm.mockReturnValue(true)
        api.setModerator.mockResolvedValue({ role: 'moderator' })
        renderPage()
        const users = panel('Users')
        const button = await within(users).findByRole('button', { name: 'Make moderator: Zara Ahmed' })
        const person = { name: 'Zara Ahmed', email: 'fan3@x.io' }
        api.fetchModerationLog.mockResolvedValue({
            entries: [{ id: 1, created_at: '2026-12-25T09:00:00Z', action: 'make_moderator', external_match_id: null, comment_text: null, actor: person, target: person }],
        })
        const loads = api.fetchAdminUsers.mock.calls.length
        fireEvent.click(button)
        expect(await within(panel('Moderation log')).findByText(/gave the moderator role to/)).toBeTruthy()
        expect(within(users).getByRole('button', { name: 'Remove moderator: Zara Ahmed' })).toBeTruthy()
        expect(api.fetchAdminUsers).toHaveBeenCalledTimes(loads)
    })

    it('sends a notice with the head count of now, and the log shows it at once', async () => {
        confirm.mockReturnValue(true)
        api.setModerator.mockResolvedValue({ role: 'moderator' })
        api.sendAnnouncement.mockResolvedValue({ people: 2, already_sent: false })
        renderPage()
        const notice = within(panel('Send notice'))
        fireEvent.click(await notice.findByRole('radio', { name: 'Moderators' }))
        expect(notice.getByText('1 person, including admins')).toBeTruthy()
        fireEvent.click(within(panel('Users')).getByRole('button', { name: 'Make moderator: Zara Ahmed' }))
        expect(await notice.findByText('2 people, including admins')).toBeTruthy()

        const person = { name: 'Ada', email: 'ada@x.io' }
        api.fetchModerationLog.mockResolvedValue({
            entries: [{ id: 1, created_at: '2026-12-25T09:00:00Z', action: 'announce_moderators', external_match_id: null, comment_text: 'Hi\n\nAll', actor: person, target: null }],
        })
        fireEvent.change(notice.getByRole('textbox', { name: 'Title' }), { target: { value: 'Hi' } })
        fireEvent.change(notice.getByRole('textbox', { name: 'Message' }), { target: { value: 'All' } })
        fireEvent.click(notice.getByRole('button', { name: 'Send notice' }))
        expect(confirm).toHaveBeenLastCalledWith('Send to the moderators and admins (2 people)?')
        expect(await within(panel('Moderation log')).findByText(/sent an announcement to the moderators and admins/)).toBeTruthy()
        expect(notice.getByText('Sent to 2 people.')).toBeTruthy()
    })

    it('gives the chart a text alternative', async () => {
        renderPage()
        const chart = panel('Predictions per day')
        const table = await within(chart).findByRole('table')
        expect(within(table).getByText('Daily prediction counts')).toBeTruthy()
        expect(within(table).getAllByRole('columnheader').map((th) => th.getAttribute('scope'))).toEqual(['col', 'col'])
    })
})
