// @vitest-environment jsdom
import React from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { setCommunitySwitch, setCommunityVisibility, setRoomState } from '../../services/communityApi'
import { fetchTeams } from '../../services/teamApi'
import CommunityPanel from './CommunityPanel'
import { asked, confirm, render } from '../../test/confirm'

vi.mock('../../services/communityApi', () => ({ setCommunitySwitch: vi.fn(), setCommunityVisibility: vi.fn(), setRoomState: vi.fn() }))
vi.mock('../../services/teamApi', () => ({ fetchTeams: vi.fn() }))

const CREST = 'https://crests.football-data.org/81.png'
const room = (id, name, extra = {}) => ({ id, kind: 'club', state: 'open', club_id: null, name, members: 0, online: 0, messages_7d: 0, ...extra })
const ROOMS = [
    room(1, 'General', { kind: 'general', members: null, online: 12, messages_7d: 1234 }),
    room(2, 'Barça', { club_id: 81, members: 9, online: 4, messages_7d: 56 }),
    room(3, 'Arsenal', { state: 'read_only', members: 1 }),
    room(4, 'Inter', { state: 'closed' }),
]
const data = (extra = {}) => ({ visible_to: 'admins', people: { admins: 1, moderators: 3, everyone: 1204 }, rooms: ROOMS, ...extra })
const query = (loaded, extra = {}) => ({ data: loaded, error: null, loading: false, reload: vi.fn(), ...extra })
const page = (q, onChanged) => (
    <MemoryRouter>
        <CommunityPanel query={q} onChanged={onChanged} />
    </MemoryRouter>
)
const panel = () => within(screen.getByRole('region', { name: 'Community' }))
const rows = () => within(panel().getByRole('list', { name: 'Rooms' })).getAllByRole('listitem')
const row = (name) => within(rows().find((li) => within(li).queryByText(name)))
const facts = (name) => row(name).getAllByRole('definition').map((d) => d.textContent)
const choice = (name) => panel().getByRole('radio', { name })
const chosen = () => panel().getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.textContent)

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
    fetchTeams.mockResolvedValue([{ id: 81, name: 'FC Barcelona', short_name: 'Barça', logo_url: CREST, league: 'Primera Division' }])
})
afterEach(() => vi.restoreAllMocks())

describe('Community on /admin: who can see it', () => {
    it.each([
        ['admins', 'Admins', 'Only admins can see it: 1 user.'],
        ['moderators', 'Moderators and admins', 'Only moderators and admins can see it: 3 users.'],
        ['everyone', 'Everyone', 'Everyone can see it: 1,204 users.'],
    ])('shows the choice "%s"', (visible_to, label, text) => {
        render(page(query(data({ visible_to }))))
        expect(chosen()).toEqual([label])
        expect(panel().getByText(text)).toBeTruthy()
    })

    it.each([
        ['admins', 'Everyone', 'Open Community to everyone? 1,203 users will get access at once, 1,204 can see it then. Everyone with a favourite club is invited to its room, once.', 'Show to everyone', false],
        ['admins', 'Moderators and admins', 'Show Community only to moderators and admins? 2 users will get access at once, 3 can see it then.', 'Show to moderators and admins', false],
        ['everyone', 'Moderators and admins', 'Show Community only to moderators and admins? 1,201 users will lose access at once. The rooms and messages stay.', 'Show to moderators and admins', true],
        ['moderators', 'Admins', 'Show Community only to admins? 2 users will lose access at once. The rooms and messages stay.', 'Show only to admins', true],
    ])('asks first, with the number of users: from %s to "%s"', async (visible_to, label, question, action, danger) => {
        confirm.mockReturnValue(false)
        const onChanged = vi.fn()
        render(page(query(data({ visible_to })), onChanged))
        const before = chosen()
        await userEvent.click(choice(label))
        expect(confirm.mock.calls).toEqual([[question]])
        expect([asked.at(-1).action, Boolean(asked.at(-1).danger)]).toEqual([action, danger])
        expect(setCommunityVisibility).not.toHaveBeenCalled()
        expect(onChanged).not.toHaveBeenCalled()
        expect(chosen()).toEqual(before)
    })

    it('shows how many people were invited and what they answered', () => {
        const { rerender } = render(page(query(data({ invitations: { sent: 1412, joined: 120, not_now: 61 } }))))
        expect(panel().getByText('Invitations to a favourite club’s room: 1,412 sent, 120 joined, 61 not now.')).toBeTruthy()
        rerender(page(query(data()))) // an older backend
        expect(panel().queryByText(/^Invitations/)).toBeNull()
    })

    it('says so when nobody gets access', async () => {
        render(page(query(data({ people: { admins: 1, moderators: 1, everyone: 9 } }))))
        await userEvent.click(choice('Moderators and admins'))
        expect(confirm.mock.calls[0][0]).toContain('Nobody gets or loses access now.')
    })

    it('changes it once, shows it at once, and then what the server says', async () => {
        let done
        setCommunityVisibility.mockReturnValue(new Promise((resolve) => (done = resolve)))
        const onChanged = vi.fn()
        const { rerender } = render(page(query(data()), onChanged))
        await userEvent.click(choice('Everyone'))
        expect(panel().getByText('Saving…')).toBeTruthy()
        expect(chosen()).toEqual(['Admins'])
        await userEvent.click(choice('Moderators and admins')) // not while it saves
        expect(confirm).toHaveBeenCalledTimes(1)
        done({ visible_to: 'everyone' })
        expect(await panel().findByText('Everyone can see it: 1,204 users.')).toBeTruthy()
        expect(chosen()).toEqual(['Everyone'])
        expect(setCommunityVisibility.mock.calls).toEqual([['everyone']])
        expect(onChanged).toHaveBeenCalledTimes(1)
        rerender(page(query(data({ visible_to: 'moderators' })), onChanged)) // another admin was faster
        expect(chosen()).toEqual(['Moderators and admins'])
    })

    it('does nothing for the choice it already has', async () => {
        render(page(query(data())))
        await userEvent.click(choice('Admins'))
        expect(confirm).not.toHaveBeenCalled()
        expect(setCommunityVisibility).not.toHaveBeenCalled()
    })

    it('says why it failed, and keeps the choice', async () => {
        setCommunityVisibility.mockRejectedValue(new ApiError("Community couldn't be changed right now. Please try again.", 503, { detail: "Community couldn't be changed right now. Please try again." }))
        const onChanged = vi.fn()
        render(page(query(data()), onChanged))
        await userEvent.click(choice('Everyone'))
        expect((await panel().findByRole('alert')).textContent).toBe("Community couldn't be changed right now. Please try again.")
        expect(chosen()).toEqual(['Admins'])
        expect(onChanged).not.toHaveBeenCalled()
    })
})

describe('Community on /admin: the rooms', () => {
    it('shows each room with its numbers, state and a link to it', async () => {
        render(page(query(data())))
        expect(rows()).toHaveLength(4)
        expect(row('General').getAllByRole('term').map((t) => t.textContent)).toEqual(['Members', 'Online now', 'Messages (7 days)'])
        expect(facts('General')).toEqual(['Everyone', '12', '1,234'])
        expect(facts('Barça')).toEqual(['9', '4', '56'])
        expect(row('Barça').getByText('Open')).toBeTruthy()
        expect(row('Arsenal').getByText('Read-only')).toBeTruthy()
        expect(row('Inter').getByText('Closed')).toBeTruthy()
        expect(row('Inter').getByRole('link', { name: 'Go to the Inter room' }).getAttribute('href')).toBe('/community/4')
        await waitFor(() => expect(rows()[1].querySelector('img')?.getAttribute('src')).toBe(CREST))
    })

    it('shows no number of people online while nobody knows it', () => {
        render(page(query(data({ rooms: [room(2, 'Barça', { online: null })] }))))
        expect(facts('Barça')).toEqual(['0', '—', '0'])
    })

    it('has the right buttons for each state', () => {
        render(page(query(data())))
        const buttons = (name) => row(name).getAllByRole('button').map((b) => b.textContent)
        expect(buttons('Barça')).toEqual(['Make read-only', 'Close room'])
        expect(buttons('Arsenal')).toEqual(['Open again', 'Close room'])
        expect(buttons('Inter')).toEqual(['Open again'])
    })

    it.each([
        ['Barça', 'Make read-only', 2, 'read_only', 'Read-only'],
        ['Barça', 'Close room', 2, 'closed', 'Closed'],
        ['Inter', 'Open again', 4, 'open', 'Open'],
    ])('%s: "%s" asks first and shows the new state at once', async (name, button, id, state, pill) => {
        setRoomState.mockResolvedValue({ state })
        const onChanged = vi.fn()
        render(page(query(data()), onChanged))
        confirm.mockReturnValueOnce(false)
        await userEvent.click(row(name).getByRole('button', { name: button }))
        expect([asked.at(-1).action, Boolean(asked.at(-1).danger)]).toEqual([button, state !== 'open'])
        expect(setRoomState).not.toHaveBeenCalled()
        await userEvent.click(row(name).getByRole('button', { name: button }))
        expect(await row(name).findByText(pill)).toBeTruthy()
        expect(setRoomState.mock.calls).toEqual([[id, state]])
        expect(onChanged).toHaveBeenCalledTimes(1)
        expect(panel().getByText(`${name} is ${pill.toLowerCase()} now.`)).toBeTruthy()
        expect(document.activeElement).not.toBe(document.body)
    })

    it('says why a change failed, and the room keeps its state', async () => {
        setRoomState.mockRejectedValue(new ApiError('Someone else changed this room at the same moment. Look at it again.', 409, { detail: 'Someone else changed this room at the same moment. Look at it again.' }))
        render(page(query(data())))
        await userEvent.click(row('Barça').getByRole('button', { name: 'Close room' }))
        expect((await row('Barça').findByRole('alert')).textContent).toBe('Someone else changed this room at the same moment. Look at it again.')
        expect(row('Barça').getByText('Open')).toBeTruthy()
    })

    it('has no search for a short list', () => {
        render(page(query(data())))
        expect(panel().queryByRole('searchbox')).toBeNull()
        expect(panel().queryByRole('button', { name: 'Show more' })).toBeNull()
    })

    it('shows a long list ten at a time, and searches all of it', async () => {
        const many = [...ROOMS, ...Array.from({ length: 20 }, (_, i) => room(10 + i, i === 19 ? 'Bayern München' : `Club ${i}`))]
        render(page(query(data({ rooms: many }))))
        expect(rows()).toHaveLength(10)
        expect(panel().getByText('Showing 10 of 24')).toBeTruthy()
        const more = panel().getByRole('button', { name: 'Show more' })
        await userEvent.click(more)
        await userEvent.click(more)
        expect(rows()).toHaveLength(24)
        expect(more.getAttribute('aria-disabled')).toBe('true')
        expect(document.activeElement).toBe(more)

        await userEvent.type(panel().getByRole('searchbox'), 'club')
        expect(panel().getByText('Showing 10 of 19')).toBeTruthy()
        await userEvent.clear(panel().getByRole('searchbox'))
        await userEvent.type(panel().getByRole('searchbox'), 'MUNCHEN')
        expect(rows().map((li) => within(li).getByRole('link').getAttribute('href'))).toEqual(['/community/29'])
        await userEvent.type(panel().getByRole('searchbox'), 'x')
        expect(panel().getByText('No rooms match “MUNCHENx”')).toBeTruthy()
    })

    it('has a retry when it cannot load', async () => {
        const failed = query(null, { error: new Error('Community isn’t available right now.') })
        render(page(failed))
        expect(panel().getByText("Couldn't load Community")).toBeTruthy()
        await userEvent.click(panel().getByRole('button', { name: /Try again/ }))
        expect(failed.reload).toHaveBeenCalledTimes(1)
    })
})

describe('Community on /admin: the switches', () => {
    const ON = { talking: true, typing: true, mentions: true }
    const LABELS = { talking: '“People are talking” pop-up', typing: '“… is typing”', mentions: 'Mentions with @' }
    const state = (name) => panel().getByRole('switch', { name: LABELS[name] }).getAttribute('aria-checked')
    const flip = (name) => userEvent.click(panel().getByRole('switch', { name: LABELS[name] }))

    it.each(Object.keys(ON))('%s: off at once, and the page loads again', async (name) => {
        const onChanged = vi.fn()
        const { rerender } = render(page(query(data({ switches: ON })), onChanged))
        expect(Object.keys(ON).map(state)).toEqual(Object.keys(ON).map(() => 'true'))
        await flip(name)
        expect(setCommunitySwitch.mock.calls).toEqual([[name, false]])
        expect([state(name), onChanged.mock.calls.length]).toEqual(['false', 1])
        rerender(page(query(data({ switches: { ...ON } })), onChanged)) // another admin has switched it on again
        expect(state(name)).toBe('true')
    })

    it('goes back, and says why, if it isn’t saved', async () => {
        setCommunitySwitch.mockRejectedValue(new ApiError('Not now.', 503, { detail: 'Not now.' }))
        const onChanged = vi.fn()
        render(page(query(data({ switches: ON })), onChanged))
        await flip('talking')
        expect([state('talking'), panel().getByRole('alert').textContent, onChanged.mock.calls.length]).toEqual(['true', 'Not now.', 0])
    })

    it('with an older backend there are none', () => {
        render(page(query(data())))
        expect(panel().queryAllByRole('switch')).toEqual([])
    })
})
