// @vitest-environment jsdom
import React from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { createMatchRoom, deleteMatchRoom, fetchMatchTeams, fetchNextMatch, setRoomState } from '../../services/communityApi'
import { localDateTime } from '../../utils/time'
import CommunityPanel from './CommunityPanel'
import { asked, confirm, render } from '../../test/confirm'

vi.mock('../../services/communityApi', () => Object.fromEntries(['setCommunitySwitch', 'setCommunityVisibility', 'setRoomState', 'createMatchRoom', 'deleteMatchRoom', 'fetchMatchTeams', 'fetchNextMatch'].map((k) => [k, vi.fn()])))
vi.mock('../../services/teamApi', () => ({ fetchTeams: vi.fn(async () => []) }))

const club = (id, name, short_name, tla, league = 'Primera Division') => ({ id, name, short_name, tla, league, logo_url: `https://crests.test/${id}.png`, club_colors: null })
const [AJAX, BARCA, REAL] = [club(678, 'AFC Ajax', 'Ajax', 'AJA', 'Champions League'), club(81, 'FC Barcelona', 'Barça', 'FCB'), club(86, 'Real Madrid CF', 'Real Madrid', 'RMA')]
const MANY = Array.from({ length: 40 }, (_, i) => club(1000 + i, `Club ${i}`, `Club ${i}`, `C${i}`))
const soon = new Date(Date.now() + 2 * 24 * 3600_000).toISOString()
const FOUND = { match: { match_id: 900, kickoff: soon, time_known: true, competition: 'Champions League', home_id: 86, away_id: 81 }, answered: true }
const general = { id: 1, kind: 'general', state: 'open', club_id: null, name: 'General', members: null, online: 2, messages_7d: 5 }
const room = (extra) => ({
    id: 50, kind: 'match', state: 'open', club_id: null, name: 'Barça vs Real Madrid', members: null, online: 2, messages_7d: 1234, kickoff: soon, followed: true, ended_at: null, end_reason: null,
    deleted_at: null, match: { home: BARCA, away: REAL, competition: null }, invited: 40, joined: 12, not_now: 3, ...extra,
})

const show = (rooms = [], onChanged = vi.fn()) => {
    const query = { data: { visible_to: 'everyone', people: { admins: 1, moderators: 3, everyone: 9 }, rooms: [general, ...rooms] }, error: null, loading: false, reload: vi.fn() }
    render(<MemoryRouter><CommunityPanel query={query} onChanged={onChanged} /></MemoryRouter>)
    return onChanged
}
const section = () => within(screen.getByRole('region', { name: 'Match rooms' }))
const click = async (name, within_ = section()) => userEvent.click(within_.getByRole('button', { name }))
const picker = (name) => within(section().getByRole('group', { name }))
const pick = async (label, name) => click(new RegExp(`^${name}`), picker(label))
const openForm = async () => {
    await click('Create a match room')
    await section().findByRole('group', { name: 'First club' })
}

beforeEach(() => {
    vi.clearAllMocks()
    confirm.mockReturnValue(true)
    fetchMatchTeams.mockResolvedValue({ teams: [AJAX, BARCA, REAL, ...MANY] })
    fetchNextMatch.mockResolvedValue(FOUND)
    createMatchRoom.mockResolvedValue({ room_id: 50 })
    deleteMatchRoom.mockResolvedValue(null)
})

describe('making a match room', () => {
    it('two clubs from the list with logos, their next match, and "Create"', async () => {
        const onChanged = show()
        await openForm()
        expect(picker('First club').getAllByRole('listitem')).toHaveLength(30)
        await userEvent.type(picker('First club').getByRole('searchbox'), 'barcelona')
        expect(picker('First club').getAllByRole('listitem').map((li) => li.textContent)).toEqual(['BarçaPrimera Division'])
        expect(picker('First club').getByRole('listitem').querySelector('img').src).toBe('https://crests.test/81.png')
        await pick('First club', 'Barça')
        expect(document.activeElement.getAttribute('aria-label')).toBe('Choose another club than Barça')
        await userEvent.type(picker('Second club').getByRole('searchbox'), 'barc')
        expect(picker('Second club').getByText('No club found for “barc”.')).toBeTruthy() // it is taken
        await userEvent.clear(picker('Second club').getByRole('searchbox'))
        await userEvent.type(picker('Second club').getByRole('searchbox'), 'rma')
        await pick('Second club', 'Real Madrid')
        expect(fetchNextMatch.mock.calls.map((c) => c.slice(0, 2))).toEqual([[81, 86]])
        const found = await section().findByText((_, el) => el.tagName === 'P' && el.textContent.startsWith('Champions League'))
        expect(found.textContent).toBe(`Champions League · ${localDateTime(soon)} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`)
        expect(section().getByText((_, el) => el.tagName === 'P' && el.textContent === 'Real Madrid vs Barça')).toBeTruthy() // as the football data has it
        await click('Create')
        expect(createMatchRoom.mock.calls).toEqual([[86, 81, { match_id: 900 }]])
        expect(section().getByText('The room for Real Madrid vs Barça is open.')).toBeTruthy()
        expect(section().queryByRole('group')).toBeNull()
        expect(onChanged).toHaveBeenCalledTimes(1)
        expect(document.activeElement.textContent).toBe('Create a match room')
    })

    it('says when only the day is fixed', async () => {
        fetchNextMatch.mockResolvedValue({ ...FOUND, match: { ...FOUND.match, time_known: false } })
        show()
        await openForm()
        await pick('First club', 'Barça')
        await pick('Second club', 'Real Madrid')
        expect(await section().findByText(/^The exact time isn’t fixed yet/)).toBeTruthy()
    })

    it('another club: the search is back, and the match is looked for again', async () => {
        show()
        await openForm()
        await pick('First club', 'Barça')
        await pick('Second club', 'Real Madrid')
        await section().findByRole('button', { name: 'Create' })
        await click('Choose another club than Barça')
        expect(document.activeElement).toBe(picker('First club').getByRole('searchbox'))
        expect(section().queryByRole('button', { name: 'Create' })).toBeNull()
        await pick('First club', 'Ajax')
        await waitFor(() => expect(fetchNextMatch.mock.calls.at(-1).slice(0, 2)).toEqual([678, 86]))
    })

    it('none found: the admin sets the time, in their own time zone', async () => {
        fetchNextMatch.mockResolvedValue({ match: null, answered: true })
        show()
        await openForm()
        await pick('First club', 'Barça')
        await pick('Second club', 'Ajax')
        const field = await section().findByLabelText(/^Kick-off in your time/)
        expect(section().getByText(/some cups aren’t in it/)).toBeTruthy()
        expect(section().getByRole('button', { name: 'Create' }).disabled).toBe(true)
        expect(section().queryByRole('button', { name: 'Try again' })).toBeNull()
        await userEvent.type(field, '2027-01-02T21:00')
        await click('Create')
        expect(createMatchRoom.mock.calls).toEqual([[81, 678, { kickoff: new Date(2027, 0, 2, 21, 0).toISOString() }]])
    })

    it('the football data doesn’t answer: try again, or set the time', async () => {
        fetchNextMatch.mockResolvedValueOnce({ match: null, answered: false })
        show()
        await openForm()
        await pick('First club', 'Barça')
        await pick('Second club', 'Real Madrid')
        expect(await section().findByText(/^The football data doesn’t answer right now/)).toBeTruthy()
        await click('Try again')
        expect(await section().findByRole('button', { name: 'Create' })).toBeTruthy()
        expect(section().queryByLabelText(/^Kick-off/)).toBeNull()
    })

    it('says why it wasn’t made, and keeps the form', async () => {
        createMatchRoom.mockRejectedValue(new ApiError('x', 409, { detail: 'This match has a room already.' }))
        const onChanged = show()
        await openForm()
        await pick('First club', 'Barça')
        await pick('Second club', 'Real Madrid')
        await userEvent.click(await section().findByRole('button', { name: 'Create' }))
        expect((await section().findByRole('alert')).textContent).toBe('This match has a room already.')
        expect(section().getByRole('group', { name: 'First club' })).toBeTruthy()
        expect(onChanged).not.toHaveBeenCalled()
    })

    it('the clubs don’t load: try again', async () => {
        fetchMatchTeams.mockRejectedValueOnce(new ApiError('x', 503, { detail: 'no' }))
        show()
        await click('Create a match room')
        await userEvent.click(await section().findByRole('button', { name: /again/i }))
        expect(await section().findByRole('group', { name: 'First club' })).toBeTruthy()
    })
})

describe('the list of match rooms', () => {
    const row = (name = 'Barça vs Real Madrid') => within(section().getByText(name).closest('li'))

    it('has the state, the kick-off and what people answered; the other rooms stay in their own list', () => {
        show([room()])
        expect(row().getAllByRole('definition').map((d) => d.textContent)).toEqual(['40', '12', '3', '1,234'])
        expect(row().getByText('Open')).toBeTruthy()
        expect(row().getByText((_, el) => el.tagName === 'P' && el.textContent === `Kick-off ${localDateTime(soon)}`)).toBeTruthy()
        expect(row().getByRole('link', { name: 'Go to the Barça vs Real Madrid room' }).getAttribute('href')).toBe('/community/50')
        expect(within(screen.getByRole('list', { name: 'Rooms' })).getAllByRole('listitem')).toHaveLength(1)
    })

    it('says so when there is none, or when an admin set the time', () => {
        show()
        expect(section().getByText(/^No match room now/)).toBeTruthy()
    })

    it('says when the match is on', () => {
        const kickoff = new Date(Date.now() - 60_000).toISOString()
        show([room({ kickoff })])
        expect(row().getByText((_, el) => el.tagName === 'P' && el.textContent === `Live · kick-off ${localDateTime(kickoff)}`)).toBeTruthy()
    })

    it('a time that an admin set is marked', () => {
        show([room({ followed: false })])
        expect(row().getByText(/\(set by an admin\)$/)).toBeTruthy()
    })

    it('read-only and close, as for every room', async () => {
        const onChanged = show([room()])
        await click('Make read-only', row())
        expect(setRoomState.mock.calls).toEqual([[50, 'read_only']])
        expect(row().getByText('Read-only')).toBeTruthy()
        expect(onChanged).toHaveBeenCalledTimes(1)
    })

    it.each([['finished', 'Full time'], ['postponed', 'Postponed'], ['cancelled', 'Cancelled']])('one that has ended (%s) can only be closed or deleted', (end_reason, text) => {
        const gone = new Date(Date.now() + 3600_000).toISOString()
        show([room({ ended_at: soon, end_reason, deleted_at: gone })])
        expect(row().getByText('Ended')).toBeTruthy()
        expect(row().getByText(new RegExp(`^${text} · kick-off`))).toBeTruthy()
        expect(row().getByText(`Deleted ${localDateTime(gone)}`)).toBeTruthy()
        expect(row().getAllByRole('button').map((b) => b.textContent)).toEqual(['Close room', 'Delete'])
    })

    it('"Delete" asks first', async () => {
        confirm.mockReturnValueOnce(false)
        const onChanged = show([room()])
        await click('Delete the room for Barça vs Real Madrid', row())
        expect(asked.at(-1)).toMatchObject({ title: 'Delete the room for Barça vs Real Madrid?', action: 'Delete room', danger: true })
        expect(deleteMatchRoom).not.toHaveBeenCalled()
        await click('Delete the room for Barça vs Real Madrid', row())
        expect(deleteMatchRoom.mock.calls).toEqual([[50]])
        expect(onChanged).toHaveBeenCalledTimes(1)
        expect(screen.getByText('The room for Barça vs Real Madrid is deleted.')).toBeTruthy()
        expect(document.activeElement.textContent).toBe('Create a match room')
    })
})
