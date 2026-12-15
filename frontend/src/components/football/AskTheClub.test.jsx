// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AskTheClub from './AskTheClub'

const api = vi.hoisted(() => ({ fetchClubAskInfo: vi.fn(), askClub: vi.fn() }))
vi.mock('../../services/askApi', () => api)

const ARTICLE = { title: 'FC Barcelona', url: 'https://en.wikipedia.org/wiki/FC_Barcelona' }
const INFO = {
    supported: true,
    article: ARTICLE,
    suggestions: {
        en: ['Who is the all-time top scorer?', 'Name all players who ever played'],
        bn: ['সর্বকালের সর্বোচ্চ গোলদাতা কে?'],
    },
}
const ANSWER = {
    answer: "Lionel Messi is the club's all-time top scorer with 672 goals.",
    answerable: true,
    evidence: [{ id: 'sec:Records#1', label: 'Wikipedia: Records' }],
    link: ARTICLE,
    as_of: '2026-12-10',
    cached: false,
}
const TOO_BROAD = {
    answer: "That's too much for a short answer. The full list is on Wikipedia.",
    answerable: false,
    evidence: [],
    link: { title: 'List of FC Barcelona players', url: 'https://en.wikipedia.org/wiki/List_of_FC_Barcelona_players' },
    as_of: '2026-12-10',
    cached: false,
}

const apiError = (status, code, message) => Object.assign(new Error(message), { status, body: { detail: message, code } })
const renderPanel = () => render(<AskTheClub teamId={81} clubName="Barça" />)
const panel = () => screen.findByRole('region', { name: 'Ask about Barça' })

beforeEach(() => {
    api.fetchClubAskInfo.mockReset()
    api.fetchClubAskInfo.mockResolvedValue(INFO)
    api.askClub.mockReset()
    api.askClub.mockResolvedValue(ANSWER)
})

describe('Ask about the club', () => {
    it('credits Wikipedia under the licence, with the article link', async () => {
        renderPanel()
        await panel()
        const footer = screen.getByText(/Not verified by FIFA-IQ/)
        expect(footer.textContent).toBe('Answers from Wikipedia (CC BY-SA). Not verified by FIFA-IQ.')
        expect(within(footer).getByRole('link', { name: 'Wikipedia' }).getAttribute('href')).toBe(ARTICLE.url)
        expect(within(footer).getByRole('link', { name: 'CC BY-SA' }).getAttribute('href')).toBe('https://creativecommons.org/licenses/by-sa/4.0/')
    })

    it('answers with section chips, the article date and a link to read more', async () => {
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'Who is the all-time top scorer?' }))
        expect(api.askClub).toHaveBeenCalledWith(81, { question: 'Who is the all-time top scorer?', lang: 'en' })

        expect(await screen.findByText(ANSWER.answer)).toBeTruthy()
        const chips = within(screen.getByRole('list', { name: 'Sections used' })).getAllByRole('listitem')
        expect(chips.map((c) => c.textContent)).toEqual(['Wikipedia: Records'])
        expect(screen.getByText('According to Wikipedia, as of 10 Dec 2026')).toBeTruthy()
        const more = screen.getByRole('link', { name: /Read more on Wikipedia/ })
        expect(more.getAttribute('href')).toBe(ARTICLE.url)
        expect(more.getAttribute('target')).toBe('_blank')
        expect(more.getAttribute('rel')).toBe('noopener noreferrer')
        expect(screen.queryByText('Saved answer')).toBeNull()
    })

    it('still links the article when the answer is not in it', async () => {
        api.askClub.mockResolvedValue(TOO_BROAD)
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'Name all players who ever played' }))
        expect(await screen.findByText('Not in the Wikipedia article')).toBeTruthy()
        expect(screen.getByText(TOO_BROAD.answer)).toBeTruthy()
        expect(screen.getByRole('link', { name: /Read more on Wikipedia/ }).getAttribute('href')).toBe(TOO_BROAD.link.url)
        expect(screen.queryByText(/According to Wikipedia/)).toBeNull()
        expect(screen.queryByRole('list', { name: 'Sections used' })).toBeNull()
    })

    it('tags saved answers and shows a typing indicator while waiting', async () => {
        let resolve
        api.askClub.mockReturnValue(new Promise((r) => (resolve = r)))
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'Who is the all-time top scorer?' }))
        expect(screen.getByText('Writing an answer…')).toBeTruthy()
        resolve({ ...ANSWER, cached: true })
        expect(await screen.findByText('Saved answer')).toBeTruthy()
        expect(screen.queryByText('Writing an answer…')).toBeNull()
    })

    it('asks in Bangla and dates the answer in Bangla', async () => {
        api.askClub.mockResolvedValue({ ...ANSWER, answer: 'লিওনেল মেসি, ৬৭২ গোল।' })
        renderPanel()
        await screen.findByRole('button', { name: 'Who is the all-time top scorer?' })
        fireEvent.click(screen.getByRole('radio', { name: 'বাংলা' }))
        fireEvent.click(screen.getByRole('button', { name: 'সর্বকালের সর্বোচ্চ গোলদাতা কে?' }))
        expect(api.askClub).toHaveBeenCalledWith(81, { question: 'সর্বকালের সর্বোচ্চ গোলদাতা কে?', lang: 'bn' })
        const answer = await screen.findByText('লিওনেল মেসি, ৬৭২ গোল।')
        expect(answer.closest('[lang]').getAttribute('lang')).toBe('bn')
        expect(screen.getByText(/^উইকিপিডিয়া অনুযায়ী, .+ পর্যন্ত$/)).toBeTruthy()
    })

    it.each([
        ['source_unavailable', 503, "Couldn't load the source", true],
        ['quota', 503, 'Free AI quota used up', true],
        ['unsupported', 404, 'Not supported yet', false],
    ])('names the failure (%s)', async (code, status, title, retry) => {
        api.askClub.mockRejectedValueOnce(apiError(status, code, `Server says ${code}.`))
        renderPanel()
        await panel()
        fireEvent.change(screen.getByLabelText('Your question about Barça'), { target: { value: 'Who founded the club?' } })
        fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
        expect(await screen.findByText(title)).toBeTruthy()
        expect(Boolean(screen.queryByRole('button', { name: /Try again/ }))).toBe(retry)
    })

    it('says when a club is not supported yet, with no question box', async () => {
        api.fetchClubAskInfo.mockResolvedValue({ supported: false, reason: 'no_page', suggestions: INFO.suggestions })
        renderPanel()
        expect(await screen.findByText(/isn't supported yet/)).toBeTruthy()
        expect(screen.queryByRole('textbox')).toBeNull()
    })

    it('shows nothing for national teams', async () => {
        api.fetchClubAskInfo.mockResolvedValue({ supported: false, reason: 'national', suggestions: INFO.suggestions })
        const { container } = renderPanel()
        await waitFor(() => expect(api.fetchClubAskInfo).toHaveBeenCalled())
        await waitFor(() => expect(container.textContent).toBe(''))
    })

    it('offers a retry when the panel itself cannot load', async () => {
        api.fetchClubAskInfo.mockRejectedValueOnce(apiError(503, 'source_unavailable', "The club's Wikipedia article couldn't be loaded."))
        renderPanel()
        expect(await screen.findByText("Couldn't load Ask about Barça")).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
        expect(await panel()).toBeTruthy()
    })

    it('highlights the key phrases of a club answer', async () => {
        api.askClub.mockResolvedValue({
            ...ANSWER,
            answer_segments: [
                { text: 'Lionel Messi', highlight: true },
                { text: " is the club's all-time top scorer with ", highlight: false },
                { text: '672 goals', highlight: true },
                { text: '.', highlight: false },
            ],
        })
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'Who is the all-time top scorer?' }))
        const log = await screen.findByRole('log')
        await waitFor(() => expect(log.querySelectorAll('mark')).toHaveLength(2))
        expect([...log.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Lionel Messi', '672 goals'])
        expect(screen.getByRole('link', { name: /Read more on Wikipedia/ })).toBeTruthy()
    })
})
