// @vitest-environment jsdom
import React from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import { sendAnnouncement } from '../../services/dashboardApi'
import SendNotice from './SendNotice'
import { asked, confirm, render } from '../../test/confirm'

vi.mock('../../services/dashboardApi', () => ({ sendAnnouncement: vi.fn() }))

const user = (id, full_name, role = 'user') => ({ id, full_name, email: `${id}@x.io`, avatar_url: null, role })
const USERS = [
    user('ada', 'Ada Admin', 'admin'),
    user('mo', 'Mo Moderator', 'moderator'),
    ...Array.from({ length: 7 }, (_, i) => user(`fan${i}`, `Fan ${i}`)),
    user('nameless', null),
]
const show = (props = {}) => {
    const query = { data: { users: USERS }, error: null, loading: false, reload: vi.fn() }
    const onSent = vi.fn()
    const ui = (extra) => <SendNotice query={query} onSent={onSent} {...props} {...extra} />
    const { rerender } = render(ui())
    return { query, onSent, update: (extra) => rerender(ui(extra)) }
}
const panel = () => within(screen.getByRole('region', { name: 'Send notice' }))
const button = (name) => panel().getByRole('button', { name })
const field = (name) => panel().getByRole('textbox', { name })
const choose = (name) => userEvent.click(panel().getByRole('radio', { name }))
const write = async (title = 'Maintenance', message = 'Back at 23:30.') => {
    await userEvent.click(field('Title'))
    await userEvent.paste(title)
    await userEvent.click(field('Message'))
    await userEvent.paste(message)
}
const send = () => userEvent.click(button('Send notice'))
const texts = () => [field('Title').value, field('Message').value]

beforeEach(() => {
    vi.resetAllMocks()
    confirm.mockReturnValue(true)
    sendAnnouncement.mockResolvedValue({ people: 10, already_sent: false })
    // jsdom has no showModal(); see NoticeBox.test.jsx.
    window.HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true
    }
    window.HTMLDialogElement.prototype.close = function close() {
        this.open = false
        this.dispatchEvent(new Event('close'))
    }
})
afterEach(() => {
    delete window.HTMLDialogElement.prototype.showModal
    delete window.HTMLDialogElement.prototype.close
    vi.restoreAllMocks()
})

describe('Send notice', () => {
    it.each([
        ['Everyone', '10 people', 'Send to everyone (10 people)?', { audience: 'everyone' }],
        ['Moderators', '2 people, including admins', 'Send to the moderators and admins (2 people)?', { audience: 'moderators' }],
    ])('asks with the head count, then sends: %s', async (name, count, question, body) => {
        const { onSent } = show()
        await choose(name)
        expect(panel().getByText(count)).toBeTruthy()
        await write('  Maintenance   tonight ', '\nFrom 23:00.\n\n\n\nBack at 23:30. ')
        await send()
        expect(confirm.mock.calls).toEqual([[question]])
        expect(sendAnnouncement.mock.calls).toEqual([[{ ...body, title: 'Maintenance tonight', message: 'From 23:00.\n\nBack at 23:30.' }]])
        expect(panel().getByText('Sent to 10 people.')).toBe(document.activeElement)
        expect(texts()).toEqual(['', ''])
        expect(panel().getByRole('radio', { name: 'Everyone' }).getAttribute('aria-checked')).toBe('true')
        expect(button('Send notice').disabled).toBe(true)
        expect(onSent).toHaveBeenCalledTimes(1)

        await write('Next')
        expect(panel().queryByText(/^Sent to/)).toBeNull()
    })

    it('counts roles changed on this page', async () => {
        show({ roles: new Map([[USERS[1], 'user'], [USERS[2], 'moderator'], [USERS[3], 'moderator']]) })
        await choose('Moderators')
        expect(panel().getByText('3 people, including admins')).toBeTruthy()
    })

    it('says one person, not 1 people', async () => {
        sendAnnouncement.mockResolvedValue({ people: 1, already_sent: false })
        show({ query: { data: { users: USERS.slice(0, 1) }, error: null, reload: vi.fn() } })
        await write()
        await send()
        expect(confirm).toHaveBeenCalledWith('Send to everyone (1 person)?')
        expect(asked.at(-1)).toMatchObject({ action: 'Send' })
        expect(asked.at(-1).danger).toBeFalsy()
        expect(panel().getByText('Sent to 1 person.')).toBeTruthy()
    })

    it('does nothing when the question is answered with no', async () => {
        confirm.mockReturnValue(false)
        const { onSent } = show()
        await write()
        await send()
        expect(sendAnnouncement).not.toHaveBeenCalled()
        expect(onSent).not.toHaveBeenCalled()
        expect(texts()).toEqual(['Maintenance', 'Back at 23:30.'])
    })

    it('says when it was already sent, and clears the form', async () => {
        sendAnnouncement.mockResolvedValue({ people: 10, already_sent: true })
        const { onSent } = show()
        await write()
        await send()
        expect(panel().getByText('Already sent in the last 10 minutes; nobody got it twice.')).toBeTruthy()
        expect(texts()).toEqual(['', ''])
        expect(onSent).toHaveBeenCalledTimes(1)
    })

    it('sends once, also when clicked again meanwhile', async () => {
        let finish
        sendAnnouncement.mockReturnValue(new Promise((resolve) => (finish = resolve)))
        show()
        await write()
        await send()
        expect(field('Title').readOnly && field('Message').readOnly).toBe(true)
        await userEvent.click(button('Sending…'))
        expect(document.activeElement).toBe(button('Sending…'))
        await act(async () => finish({ people: 10, already_sent: false }))
        expect(sendAnnouncement).toHaveBeenCalledTimes(1)
        expect(confirm).toHaveBeenCalledTimes(1)
    })
})

describe('one user', () => {
    const search = async (text) => {
        await userEvent.clear(panel().getByRole('searchbox'))
        await userEvent.type(panel().getByRole('searchbox'), text)
    }
    const found = () => within(panel().getByRole('radiogroup', { name: 'Send to' })).getAllByRole('radio')

    it('is found by name or email, chosen and named in the question', async () => {
        sendAnnouncement.mockResolvedValue({ people: 1, already_sent: false })
        show()
        await choose('One user')
        await write()
        expect(button('Send notice').disabled).toBe(true) // nobody chosen yet
        await search('nameless@')
        expect(found()).toHaveLength(1)
        await search('FAN 3')
        await userEvent.click(found()[0])
        expect(found()[0].getAttribute('aria-checked')).toBe('true')
        await send()
        expect(confirm).toHaveBeenCalledWith('Send to Fan 3 (fan3@x.io)?')
        expect(sendAnnouncement).toHaveBeenCalledWith({ audience: 'user', user_id: 'fan3', title: 'Maintenance', message: 'Back at 23:30.' })
        await choose('One user')
        expect(panel().getByRole('searchbox').value).toBe('') // nobody is left chosen for the next one
        expect(panel().queryByRole('radiogroup', { name: 'Send to' })).toBeNull()
    })

    it('uses the email of someone without a name', async () => {
        show()
        await choose('One user')
        await write()
        await search('nameless')
        await userEvent.click(found()[0])
        await send()
        expect(confirm).toHaveBeenCalledWith('Send to nameless@x.io?')
    })

    it('shows five at most, and says so when there are more or none', async () => {
        show()
        await choose('One user')
        await search('fan')
        expect(found()).toHaveLength(5)
        expect(panel().getByText('Showing 5 of 7. Type more to find the right one.')).toBeTruthy()
        await search('zzz')
        expect(panel().getByText('No users match “zzz”')).toBeTruthy()
    })

    it('lets go of the choice when the search changes', async () => {
        show()
        await choose('One user')
        await write()
        await search('fan 3')
        await userEvent.click(found()[0])
        expect(button('Send notice').disabled).toBe(false)
        await userEvent.type(panel().getByRole('searchbox'), '{Backspace}')
        expect(button('Send notice').disabled).toBe(true)
        await userEvent.type(panel().getByRole('searchbox'), '{Enter}')
        expect(confirm).not.toHaveBeenCalled()
    })
})

describe('the text', () => {
    it('counts characters as the server does, and stops at 80 and 500', async () => {
        show()
        await write('⚽'.repeat(80), 'x'.repeat(500))
        expect(panel().getByText('80/80')).toBeTruthy()
        expect(panel().getByText('500/500')).toBeTruthy()
        expect(button('Send notice').disabled || button('Preview').disabled).toBe(false)
        await userEvent.type(field('Title'), '!')
        expect(panel().getByRole('alert').textContent).toBe('At most 80 characters.')
        expect(field('Title').getAttribute('aria-invalid')).toBe('true')
        expect(button('Send notice').disabled && button('Preview').disabled).toBe(true)
        await userEvent.type(field('Title'), '{Backspace}')
        await userEvent.type(field('Message'), '!')
        expect(panel().getByRole('alert').textContent).toBe('At most 500 characters.')
        expect(button('Send notice').disabled && button('Preview').disabled).toBe(true)
    })

    it.each([[' ', 'Text'], ['Text', ' \n ']])('needs a title and a message', async (title, message) => {
        show()
        await write(title, message)
        expect(button('Send notice').disabled && button('Preview').disabled).toBe(true)
    })

    it('is shown in the real box before sending, and nothing is sent', async () => {
        show()
        await write(' Maintenance   tonight', 'From 23:00.\n\n\n\n<b>Back</b> at 23:30.')
        await userEvent.click(button('Preview'))
        const box = screen.getByRole('dialog', { name: 'Maintenance tonight' })
        expect(within(box).getByText('Announcement')).toBeTruthy()
        expect(box.querySelector('#notice-text p').textContent).toBe('From 23:00.\n\n<b>Back</b> at 23:30.')
        expect(box.closest('form')).toBeNull()
        await userEvent.click(within(box).getByRole('button', { name: 'Got it' }))
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(sendAnnouncement).not.toHaveBeenCalled()
        expect(field('Title').value).toBe(' Maintenance   tonight')
    })
})

describe('when it fails', () => {
    it.each([
        [403, 'Admin privileges required.'],
        [404, 'That account is no longer there.'],
        [422, 'The title can be at most 80 characters.'],
        [503, "The announcement couldn't be sent right now. Please try again: nobody gets it twice."],
        [null, 'We couldn’t reach the server. Check your connection and try again.'],
    ])('says why, keeps the text and can be tried again (%s)', async (status, words) => {
        sendAnnouncement.mockRejectedValueOnce(status ? new ApiError(words, status, { detail: words }) : new TypeError('Failed to fetch'))
        const { onSent } = show()
        await write()
        await send()
        expect((await panel().findByRole('alert')).textContent).toBe(words)
        expect(texts()).toEqual(['Maintenance', 'Back at 23:30.'])
        expect(onSent).not.toHaveBeenCalled()
        await send()
        await waitFor(() => expect(panel().getByText('Sent to 10 people.')).toBeTruthy())
        expect(panel().queryByRole('alert')).toBeNull()
    })

    it('keeps the text when the users can’t be loaded, and doesn’t send without a head count', async () => {
        const { query, update } = show()
        await write()
        update({ query: { ...query, data: null, error: new Error('No users now.') } })
        expect(panel().getByText("Couldn't load users")).toBeTruthy()
        expect(texts()).toEqual(['Maintenance', 'Back at 23:30.'])
        expect(button('Send notice').disabled).toBe(true)
        expect(button('Preview').disabled).toBe(false)
        await userEvent.click(button(/Try again/))
        expect(query.reload).toHaveBeenCalledTimes(1)
    })
})
