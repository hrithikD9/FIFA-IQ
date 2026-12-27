// @vitest-environment jsdom
import React from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { setModerator } from '../../services/dashboardApi'
import UsersTable from './UsersTable'
import { asked, confirm, render } from '../../test/confirm'

// Making and removing moderators. Search, sorting and paging are in AdminDashboard.test.jsx.

vi.mock('../../services/dashboardApi', () => ({ setModerator: vi.fn() }))

const user = (id, role, full_name) => ({
    id, role, full_name, email: `${id}@x.io`, avatar_url: null, provider: 'email', created_at: '2026-12-01T00:00:00Z', last_sign_in_at: null, prediction_count: 0,
})
const USERS = [user('ada', 'admin', 'Ada'), user('mo', 'moderator', 'Mo'), user('fay', 'user', 'Fay'), user('bo', 'user', null)]
const row = (email) => screen.getByText(email).closest('tr')
const names = () => screen.getAllByRole('row').slice(1).map((tr) => within(tr).getByText(/@x\.io$/).textContent)
const button = (name) => screen.getByRole('button', { name })
const refusal = (status, detail) => new ApiError(detail, status, { detail })

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
})

describe('moderators in the users table', () => {
    it('shows each role, and the button that fits it; none for admins', () => {
        render(<UsersTable users={USERS} />)
        const cells = Object.fromEntries(['ada', 'mo', 'fay', 'bo'].map((id) => [id, within(row(`${id}@x.io`)).getAllByRole('cell')[0]]))
        expect(cells.ada.textContent).toBe('Admin')
        expect(within(cells.ada).queryByRole('button')).toBeNull()
        expect(cells.mo.textContent).toBe('ModeratorRemove moderator')
        expect(cells.fay.textContent).toBe('UserMake moderator')
        expect(button('Make moderator: bo@x.io')).toBeTruthy() // no name: the email
    })

    it('filters the moderators and the admins', async () => {
        render(<UsersTable users={USERS} />)
        expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['All', 'Admins', 'Moderators', 'Active 7d'])
        await userEvent.click(screen.getByRole('radio', { name: 'Moderators' }))
        expect(names()).toEqual(['mo@x.io'])
        await userEvent.click(screen.getByRole('radio', { name: 'Admins' }))
        expect(names()).toEqual(['ada@x.io'])
    })

    it('makes a moderator only after asking, and removes one again', async () => {
        const onRoleChanged = vi.fn()
        confirm.mockReturnValueOnce(false)
        setModerator.mockResolvedValueOnce({ role: 'moderator' }).mockResolvedValueOnce({ role: 'user' })
        render(<UsersTable users={USERS} onRoleChanged={onRoleChanged} />)
        await userEvent.click(button('Make moderator: Fay'))
        expect(confirm).toHaveBeenLastCalledWith('Make Fay (fay@x.io) a moderator? They can remove or keep reported comments and mute people.')
        expect(asked.at(-1)).toMatchObject({ action: 'Make moderator' })
        expect(asked.at(-1).danger).toBeFalsy()
        expect(setModerator).not.toHaveBeenCalled()
        await userEvent.click(button('Make moderator: Fay'))
        await waitFor(() => expect(within(row('fay@x.io')).getByText('Moderator')).toBeTruthy())
        expect(screen.getByRole('status').textContent).toBe('Fay is now a moderator.')
        expect(document.activeElement).toBe(button('Remove moderator: Fay'))
        await userEvent.click(button('Remove moderator: Fay'))
        expect(confirm).toHaveBeenLastCalledWith('Remove the moderator role from Fay (fay@x.io)? They can’t moderate comments any more.')
        expect(asked.at(-1)).toMatchObject({ action: 'Remove moderator', danger: true })
        await waitFor(() => expect(within(row('fay@x.io')).getByText('User')).toBeTruthy())
        expect(screen.getByRole('status').textContent).toBe('Fay is no longer a moderator.')
        expect(setModerator.mock.calls).toEqual([['fay', true], ['fay', false]])
        expect(onRoleChanged).toHaveBeenCalledTimes(2)
    })

    it('someone removed leaves the "Moderators" filter, and focus stays in the table', async () => {
        setModerator.mockResolvedValue({ role: 'user' })
        render(<UsersTable users={USERS} />)
        await userEvent.click(screen.getByRole('radio', { name: 'Moderators' }))
        await userEvent.click(button('Remove moderator: Mo'))
        expect(await screen.findByText('No users match this filter')).toBeTruthy()
        expect(document.activeElement).not.toBe(document.body)
    })

    it('says why the server refused, and is sent once', async () => {
        let refuse
        setModerator.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
        const onRoleChanged = vi.fn()
        render(<UsersTable users={USERS} onRoleChanged={onRoleChanged} />)
        await userEvent.click(button('Make moderator: Fay'))
        expect(button('Make moderator: Fay').textContent).toBe('Saving…')
        await userEvent.click(button('Make moderator: Fay'))
        const why = 'This person is muted. Wait until the mute ends, or end it first.'
        await act(async () => refuse(refusal(409, why)))
        expect(within(row('fay@x.io')).getByRole('alert').textContent).toBe(why)
        expect(within(row('fay@x.io')).getByText('User')).toBeTruthy()
        expect([setModerator.mock.calls.length, onRoleChanged.mock.calls.length]).toEqual([1, 0])
    })

    it('newer data from "Refresh" wins over a change made here', async () => {
        setModerator.mockResolvedValue({ role: 'moderator' })
        const view = render(<UsersTable users={USERS} />)
        await userEvent.click(button('Make moderator: Fay'))
        await waitFor(() => expect(within(row('fay@x.io')).getByText('Moderator')).toBeTruthy())
        view.rerender(<UsersTable users={USERS.map((u) => ({ ...u }))} />)
        expect(within(row('fay@x.io')).getByText('User')).toBeTruthy()
    })
})
