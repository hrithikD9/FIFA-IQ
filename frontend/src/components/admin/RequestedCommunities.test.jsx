// @vitest-environment jsdom
import React from 'react'
import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { decideRequest } from '../../services/communityApi'
import { localDateTime } from '../../utils/time'
import RequestedCommunities from './RequestedCommunities'
import { asked, confirm, render } from '../../test/confirm'

vi.mock('../../services/communityApi', () => ({ decideRequest: vi.fn() }))

const [FIRST, LAST] = ['2026-12-24T09:00:00Z', '2026-12-26T18:30:00Z']
const club = (name, people, extra) => ({ key: name.toLowerCase(), name, other_names: [], people, first_asked_at: FIRST, last_asked_at: LAST, ...extra })
const MOHAMEDAN = club('Mohamedan SC', 1204, { other_names: ['mohamedan s.c.', 'MOHAMEDAN SC'] })
const BANGLA = club('আবাহনী', 1)
const query = (requests, extra = {}) => ({ data: { requests }, error: null, loading: false, reload: vi.fn(), ...extra })
const panel = () => within(screen.getByRole('region', { name: 'Requested communities' }))
const rows = () => panel().queryAllByRole('listitem')
const field = (name) => panel().getByRole('textbox', { name: `Name of the room for ${name}` })
const button = (name) => panel().getByRole('button', { name })

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
    decideRequest.mockResolvedValue({ room_id: 9 })
})
afterEach(() => vi.restoreAllMocks())

describe('Requested communities on /admin', () => {
    it('shows each club once: how many people asked, when, and the other spellings', () => {
        render(<RequestedCommunities query={query([MOHAMEDAN, BANGLA])} />)
        const [one, two] = rows().map((li) => li.textContent)
        expect(one).toContain(`1,204 people asked · first ${localDateTime(FIRST)} · last ${localDateTime(LAST)}`)
        expect(one).toContain('Also written: mohamedan s.c., MOHAMEDAN SC')
        expect(two).toContain(`1 person asked · ${localDateTime(LAST)}`)
        expect(two).not.toContain('Also written')
        expect(panel().getByRole('heading', { name: 'আবাহনী' }).lang).toBe('bn')
        expect(field('আবাহনী').value).toBe('আবাহনী')
    })

    it('says so when nobody asks', () => {
        render(<RequestedCommunities query={query([])} />)
        expect(panel().getByText('Nobody is waiting for a room.')).toBeTruthy()
    })

    it('approves with the corrected name, after a question', async () => {
        const onChanged = vi.fn()
        const { rerender } = render(<RequestedCommunities query={query([MOHAMEDAN, BANGLA])} onChanged={onChanged} />)
        fireEvent.change(field('Mohamedan SC'), { target: { value: ' Mohammedan SC ' } })
        await userEvent.click(button('Approve Mohamedan SC'))
        expect(confirm).toHaveBeenCalledExactlyOnceWith('Open a room for “Mohammedan SC”? The 1,204 people who asked will get a notice. Nobody is put into the room.')
        expect(asked.at(-1)).toMatchObject({ action: 'Open room' })
        expect(asked.at(-1).danger).toBeFalsy()
        expect(decideRequest).toHaveBeenCalledExactlyOnceWith('mohamedan sc', 'approved', 'Mohammedan SC')
        expect(panel().getByRole('status').textContent).toBe('The room “Mohammedan SC” is open.')
        expect(rows()).toHaveLength(1)
        expect(onChanged).toHaveBeenCalledTimes(1)
        expect(document.activeElement).not.toBe(document.body)
        rerender(<RequestedCommunities query={query([{ ...MOHAMEDAN, people: 1 }, BANGLA])} onChanged={onChanged} />) // asked for again
        expect(rows()).toHaveLength(2)
    })

    it('declines after a question', async () => {
        render(<RequestedCommunities query={query([BANGLA])} />)
        fireEvent.change(field('আবাহনী'), { target: { value: 'Something else' } })
        await userEvent.click(button('Decline আবাহনী'))
        expect(confirm).toHaveBeenCalledExactlyOnceWith('Decline the request for “আবাহনী”? The person who asked will get a notice.')
        expect(asked.at(-1)).toMatchObject({ action: 'Decline', danger: true })
        expect(decideRequest).toHaveBeenCalledExactlyOnceWith('আবাহনী', 'declined', undefined)
        expect(panel().getByRole('status').textContent).toBe('The request for “আবাহনী” is declined.')
        expect(panel().getByText('Nobody is waiting for a room.')).toBeTruthy()
    })

    it('does nothing without a yes', async () => {
        confirm.mockReturnValue(false)
        render(<RequestedCommunities query={query([BANGLA])} />)
        await userEvent.click(button('Approve আবাহনী'))
        await userEvent.click(button('Decline আবাহনী'))
        expect(confirm).toHaveBeenCalledTimes(2)
        expect(decideRequest).not.toHaveBeenCalled()
        expect(rows()).toHaveLength(1)
    })

    it('says that the name already has a room, and keeps the request and the name', async () => {
        const detail = '“Barça” already has a room. People find it with the search.'
        decideRequest.mockRejectedValue(new ApiError(detail, 409, { detail }))
        render(<RequestedCommunities query={query([MOHAMEDAN])} />)
        fireEvent.change(field('Mohamedan SC'), { target: { value: 'Barcelona' } })
        await userEvent.click(button('Approve Mohamedan SC'))
        const alert = panel().getByRole('alert')
        expect(alert.textContent).toBe(detail)
        expect(field('Mohamedan SC').getAttribute('aria-describedby')).toBe(alert.id)
        expect([field('Mohamedan SC').value, rows().length]).toEqual(['Barcelona', 1])
        expect(document.activeElement).toBe(button('Approve Mohamedan SC'))
        fireEvent.change(field('Mohamedan SC'), { target: { value: 'Barcelona SC' } })
        expect(panel().queryByRole('alert')).toBeNull()
        await userEvent.click(button('Approve Mohamedan SC')) // and it can be tried again
        expect(decideRequest).toHaveBeenLastCalledWith('mohamedan sc', 'approved', 'Barcelona SC')
    })

    it('wants a name, and sends one decision at a time', async () => {
        render(<RequestedCommunities query={query([BANGLA])} />)
        fireEvent.change(field('আবাহনী'), { target: { value: '  ' } })
        await userEvent.click(button('Approve আবাহনী'))
        expect(panel().getByRole('alert').textContent).toBe('Write the room’s name first.')
        expect(confirm).not.toHaveBeenCalled()
        decideRequest.mockReturnValue(new Promise(() => {}))
        await userEvent.click(button('Decline আবাহনী'))
        await userEvent.click(button('Approve আবাহনী'))
        await userEvent.click(button('Decline আবাহনী'))
        expect(decideRequest).toHaveBeenCalledTimes(1)
        expect(button('Decline আবাহনী').textContent).toBe('Declining…')
    })
})
