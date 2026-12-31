// @vitest-environment jsdom
import React from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { localDateTime } from '../../utils/time'
import ModerationLog from './ModerationLog'

const AT = '2026-12-25T09:00:00Z'
const ADA = { name: 'Ada Admin', email: 'ada@x.io' }
const entry = (id, extra = {}) => ({
    id, created_at: AT, action: 'remove_comment', external_match_id: 7, comment_text: `Text ${id}`,
    actor: ADA, target: { name: 'Fan One', email: 'fan@x.io' }, ...extra,
})
const show = (entries, extra = {}) => {
    const query = { data: entries && { entries }, error: null, loading: false, reload: vi.fn(), ...extra }
    render(
        <MemoryRouter>
            <ModerationLog query={query} />
        </MemoryRouter>,
    )
    return query
}
const panel = () => within(screen.getByRole('region', { name: 'Moderation log' }))
const rows = () => panel().queryAllByRole('listitem')

describe('Moderation log', () => {
    it.each([
        ['remove_comment', 'removed a comment by'],
        ['remove_reply', 'removed a reply by'],
        ['keep_comment', 'kept a comment and cleared its reports, by'],
        ['keep_reply', 'kept a reply and cleared its reports, by'],
    ])('says who did what to whom (%s)', (action, words) => {
        show([entry(1, { action })])
        expect(rows()[0].querySelector('p').textContent).toBe(`Ada Admin (ada@x.io) ${words} Fan One (fan@x.io)`)
    })

    it('shows the text, the time and a link to the match', () => {
        show([entry(1, { comment_text: 'খুব খারাপ' })])
        expect(panel().getByText('খুব খারাপ').lang).toBe('bn')
        expect(panel().getByText(localDateTime(AT)).tagName).toBe('TIME')
        expect(panel().getByRole('link', { name: 'Open the match →' }).getAttribute('href')).toBe('/results/7')
    })

    it.each([
        ['make_moderator', 'gave the moderator role to'],
        ['remove_moderator', 'took the moderator role from'],
        ['hide_profile', 'hid the profile of'],
        ['show_profile', 'showed the profile again of'],
    ])('shows a role change or a hidden or shown profile without a text or match (%s)', (action, words) => {
        show([entry(1, { action, external_match_id: null, comment_text: null })])
        const [first, second, ...rest] = rows()[0].querySelectorAll('p')
        expect(first.textContent).toBe(`Ada Admin (ada@x.io) ${words} Fan One (fan@x.io)`)
        expect(second.textContent).toBe(localDateTime(AT))
        expect(rest).toEqual([])
        expect(panel().queryByRole('link')).toBeNull()
    })

    it('shows until when someone was muted, and the end of a mute without a text or match', () => {
        const UNTIL = '2026-12-26T09:00:00Z'
        show([
            entry(2, { action: 'unmute', external_match_id: null, comment_text: null, muted_until: null }),
            entry(1, { action: 'mute', muted_until: UNTIL }),
        ])
        const [ended, muted] = rows()
        expect(ended.querySelector('p').textContent).toBe('Ada Admin (ada@x.io) ended the mute of Fan One (fan@x.io)')
        expect(ended.querySelectorAll('p')).toHaveLength(2)
        expect(muted.querySelector('p').textContent).toBe(`Ada Admin (ada@x.io) muted Fan One (fan@x.io) until ${localDateTime(UNTIL)}`)
        expect(within(muted).getByText('Text 1')).toBeTruthy()
    })

    it.each([
        ['announce_everyone', 'sent an announcement to everyone'],
        ['announce_moderators', 'sent an announcement to the moderators and admins'],
        ['announce_user', 'sent an announcement to Fan One (fan@x.io)'],
    ])('shows an announcement with its text, without a match (%s)', (action, words) => {
        const text = 'Maintenance tonight\n\nBack at 23:30.'
        show([entry(1, { action, external_match_id: null, comment_text: text, ...(action !== 'announce_user' && { target: null }) })])
        expect(rows()[0].querySelector('p').textContent).toBe(`Ada Admin (ada@x.io) ${words}`)
        expect(rows()[0].querySelector('blockquote').textContent).toBe(text)
        expect(panel().queryByRole('link')).toBeNull()
    })

    it.each([
        [{ action: 'remove_message' }, 'removed a message by Fan One (fan@x.io) in the Community room Barça'],
        [{ action: 'keep_message' }, 'kept a message and cleared its reports, by Fan One (fan@x.io) in the Community room Barça'],
        [{ action: 'mute', muted_until: AT }, `muted Fan One (fan@x.io) until ${localDateTime(AT)}, for a message in the Community room Barça`],
    ])('shows what was done to a message in Community, with its text and room ($action)', (extra, words) => {
        show([entry(1, { external_match_id: null, chat_message_id: 9, room_name: 'Barça', ...extra })])
        expect(rows()[0].querySelector('p').textContent).toBe(`Ada Admin (ada@x.io) ${words}`)
        expect(rows()[0].querySelector('blockquote').textContent).toBe('Text 1')
        expect(panel().queryByRole('link')).toBeNull()
    })

    it.each([
        ['room_read_only', 'made a Community room read-only: Barça'],
        ['room_open', 'opened a Community room again: Barça'],
        ['room_closed', 'closed a Community room: Barça'],
        ['request_approved', 'approved the request for a Community room: Barça'],
        ['request_declined', 'declined the request for a Community room: Barça'],
        ['community_admins', 'made Community visible to admins only'],
        ['community_moderators', 'made Community visible to moderators and admins only'],
        ['community_everyone', 'made Community visible to everyone'],
        ['community_talking_on', 'switched “People are talking” in Community on'],
        ['community_talking_off', 'switched “People are talking” in Community off'],
        ['community_typing_on', 'switched “is typing” in Community on'],
        ['community_typing_off', 'switched “is typing” in Community off'],
        ['community_mentions_on', 'switched mentions in Community on'],
        ['community_mentions_off', 'switched mentions in Community off'],
    ])('shows a changed room, and who can see Community, without a person or text (%s)', (action, words) => {
        const room_name = action.startsWith('community_') ? null : 'Barça'
        show([entry(1, { action, external_match_id: null, comment_text: null, target: null, room_name })])
        expect([...rows()[0].querySelectorAll('p')].map((p) => p.textContent)).toEqual([`Ada Admin (ada@x.io) ${words}`, localDateTime(AT)])
    })

    it.each([
        ['news_on', 'switched News on'],
        ['news_off', 'switched News off'],
        ['news_hide', 'hid a headline in News'],
    ])('names what was done with News, and nothing more (%s)', (action, words) => {
        show([entry(1, { action, external_match_id: null, comment_text: null, target: null })])
        expect(rows()[0].textContent).toBe(`Ada Admin (ada@x.io) ${words}${localDateTime(AT)}`)
    })

    it('says when the text of an announcement went with the account it was for', () => {
        show([entry(1, { action: 'announce_user', external_match_id: null, comment_text: null, target: null })])
        expect(rows()[0].querySelector('p').textContent).toBe('Ada Admin (ada@x.io) sent an announcement to a deleted account')
        expect(panel().getByText('The text was erased with the account.')).toBeTruthy()
    })

    it('uses the email for someone without a name, and names nobody whose account is gone', () => {
        show([entry(2, { actor: { name: null, email: 'ada@x.io' } }), entry(1, { target: null, comment_text: null })])
        const [first, second] = rows()
        expect(first.querySelector('p').textContent).toBe('ada@x.io removed a comment by Fan One (fan@x.io)')
        expect(second.querySelector('p').textContent).toBe('Ada Admin (ada@x.io) removed a comment by a deleted account')
        expect(within(second).getByText('The text was erased with the account.')).toBeTruthy()
    })

    it('shows ten at a time', async () => {
        show(Array.from({ length: 12 }, (_, i) => entry(12 - i)))
        expect(rows()).toHaveLength(10)
        expect(panel().getByText('Showing 1–10 of 12')).toBeTruthy()
        await userEvent.click(panel().getByRole('button', { name: 'Next' }))
        expect(rows().map((r) => r.querySelector('blockquote').textContent)).toEqual(['Text 2', 'Text 1'])
        expect(panel().getByRole('button', { name: 'Next' }).disabled).toBe(true)
        await userEvent.click(panel().getByRole('button', { name: 'Previous' }))
        expect(rows()).toHaveLength(10)
    })

    it('has no page buttons when it is short', () => {
        show([entry(1)])
        expect(panel().queryByRole('navigation')).toBeNull()
    })

    it('says when it is empty', () => {
        show([])
        expect(panel().getByText('Nothing in the log yet.')).toBeTruthy()
    })

    it('offers another try when loading failed', async () => {
        const query = show(null, { error: new Error('The moderation log is unavailable.') })
        expect(panel().getByText("Couldn't load the moderation log")).toBeTruthy()
        await userEvent.click(panel().getByRole('button', { name: /Try again/ }))
        expect(query.reload).toHaveBeenCalled()
    })
})
