// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AskTheMatch from './AskTheMatch'

const api = vi.hoisted(() => ({ fetchAskSuggestions: vi.fn(), askMatch: vi.fn() }))
vi.mock('../../services/askApi', () => api)

const SUGGESTIONS = {
    en: ['How did the match turn?', 'Who had more possession?'],
    bn: ['ম্যাচের মোড় কীভাবে ঘুরল?'],
}

const ANSWER = {
    answer: 'Saka scored early and Arsenal held on to win 2–1.',
    answerable: true,
    evidence: [
        { id: 'goal-1', label: "Goal: Bukayo Saka 14'" },
        { id: 'score', label: 'Final score' },
    ],
    cached: false,
}

const UNANSWERABLE = { answer: "That isn't in this match's data.", answerable: false, evidence: [], cached: false }

const deferred = () => {
    let resolve
    const promise = new Promise((r) => {
        resolve = r
    })
    return { promise, resolve }
}

const renderPanel = () => render(<AskTheMatch matchId={42} />)
const input = () => screen.getByLabelText('Your question about this match')

beforeEach(() => {
    api.fetchAskSuggestions.mockReset()
    api.fetchAskSuggestions.mockResolvedValue(SUGGESTIONS)
    api.askMatch.mockReset()
    api.askMatch.mockResolvedValue(ANSWER)
})

describe('Ask the match', () => {
    it('asks a suggested question and shows evidence chips in plain words', async () => {
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'How did the match turn?' }))
        expect(api.askMatch).toHaveBeenCalledWith(42, { question: 'How did the match turn?', lang: 'en' })

        expect(await screen.findByText(ANSWER.answer)).toBeTruthy()
        const chips = within(screen.getByRole('list', { name: 'Facts used' })).getAllByRole('listitem')
        expect(chips.map((c) => c.textContent)).toEqual(["Goal: Bukayo Saka 14'", 'Final score'])
        expect(screen.queryByText('goal-1')).toBeNull()
        expect(screen.queryByText('Saved answer')).toBeNull()
        expect(screen.getByText("Only from this match's data")).toBeTruthy()
    })

    it('shows a typing indicator while waiting', async () => {
        const reply = deferred()
        api.askMatch.mockReturnValue(reply.promise)
        renderPanel()
        fireEvent.change(input(), { target: { value: 'Who scored?' } })
        fireEvent.click(screen.getByRole('button', { name: 'Ask' }))

        expect(screen.getByText('Writing an answer…')).toBeTruthy()
        expect(screen.getByText('Who scored?')).toBeTruthy()
        expect(input().value).toBe('')
        reply.resolve(ANSWER)
        await waitFor(() => expect(screen.queryByText('Writing an answer…')).toBeNull())
    })

    it('tags saved answers', async () => {
        api.askMatch.mockResolvedValue({ ...ANSWER, cached: true })
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'How did the match turn?' }))
        expect(await screen.findByText('Saved answer')).toBeTruthy()
    })

    it('marks questions the data cannot answer in amber', async () => {
        api.askMatch.mockResolvedValue(UNANSWERABLE)
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'Who had more possession?' }))
        expect(await screen.findByText("Not in this match's data")).toBeTruthy()
        expect(screen.getByText(UNANSWERABLE.answer)).toBeTruthy()
        expect(screen.queryByRole('list', { name: 'Facts used' })).toBeNull()
    })

    it('asks in Bangla after switching language', async () => {
        api.askMatch.mockResolvedValue({ ...UNANSWERABLE, answer: 'এই ম্যাচের ডেটায় এর উত্তর নেই।' })
        renderPanel()
        await screen.findByRole('button', { name: 'How did the match turn?' })
        fireEvent.click(screen.getByRole('radio', { name: 'বাংলা' }))

        fireEvent.click(screen.getByRole('button', { name: 'ম্যাচের মোড় কীভাবে ঘুরল?' }))
        expect(api.askMatch).toHaveBeenCalledWith(42, { question: 'ম্যাচের মোড় কীভাবে ঘুরল?', lang: 'bn' })
        const answer = await screen.findByText('এই ম্যাচের ডেটায় এর উত্তর নেই।')
        expect(answer.closest('[lang]').getAttribute('lang')).toBe('bn')
        expect(screen.getByText('এই ম্যাচের ডেটায় নেই')).toBeTruthy()
    })

    const apiError = (status, code, message) => Object.assign(new Error(message), { status, body: { detail: message, code } })

    it.each([
        ['not_configured', 503, 'AI not set up', false],
        ['refused', 503, 'AI provider refused the request', false],
        ['quota', 503, 'Free AI quota used up', true],
        ['timeout', 504, 'The AI took too long', true],
    ])('names the failure (%s) and offers a retry only when it can help', async (code, status, title, retry) => {
        api.askMatch.mockRejectedValueOnce(apiError(status, code, `Server says ${code}.`))
        renderPanel()
        fireEvent.change(input(), { target: { value: 'Who scored?' } })
        fireEvent.submit(input().closest('form'))

        expect(await screen.findByText(title)).toBeTruthy()
        expect(screen.getByText(`Server says ${code}.`)).toBeTruthy()
        expect(Boolean(screen.queryByRole('button', { name: /Try again/ }))).toBe(retry)
    })

    it('retries the same question without repeating it, then answers', async () => {
        api.askMatch.mockRejectedValueOnce(apiError(504, 'timeout', 'The AI took too long to answer.'))
        renderPanel()
        fireEvent.change(input(), { target: { value: 'Who scored?' } })
        fireEvent.submit(input().closest('form'))

        expect(await screen.findByText('The AI took too long')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
        expect(await screen.findByText(ANSWER.answer)).toBeTruthy()
        expect(api.askMatch).toHaveBeenLastCalledWith(42, { question: 'Who scored?', lang: 'en' })
        expect(screen.getAllByText('Who scored?')).toHaveLength(1)
        expect(screen.queryByText('The AI took too long')).toBeNull()
    })

    it('shows only one failed bubble at a time', async () => {
        api.askMatch.mockRejectedValue(apiError(504, 'timeout', 'The AI took too long to answer.'))
        renderPanel()
        fireEvent.change(input(), { target: { value: 'Who scored?' } })
        fireEvent.submit(input().closest('form'))
        await screen.findByText('The AI took too long')

        for (let i = 0; i < 2; i++) {
            fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
            await waitFor(() => expect(screen.getByRole('button', { name: /Try again/ }).disabled).toBe(false))
        }
        fireEvent.change(input(), { target: { value: 'Who was sent off?' } })
        fireEvent.submit(input().closest('form'))
        await waitFor(() => expect(api.askMatch).toHaveBeenCalledTimes(4))
        await waitFor(() => expect(screen.getAllByText('The AI took too long')).toHaveLength(1))
        expect(screen.getAllByText('Who scored?')).toHaveLength(1)
    })

    it('says when the server cannot be reached', async () => {
        api.askMatch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
        renderPanel()
        fireEvent.change(input(), { target: { value: 'Who scored?' } })
        fireEvent.submit(input().closest('form'))
        expect(await screen.findByText("Couldn't reach FIFA-IQ")).toBeTruthy()
    })

    it('limits questions to 200 characters and ignores blank ones', async () => {
        renderPanel()
        expect(input().getAttribute('maxLength')).toBe('200')
        fireEvent.change(input(), { target: { value: 'Who won?' } })
        expect(screen.getByText('8/200')).toBeTruthy()

        fireEvent.change(input(), { target: { value: '   ' } })
        expect(screen.getByRole('button', { name: 'Ask' }).disabled).toBe(true)
        fireEvent.submit(input().closest('form'))
        expect(api.askMatch).not.toHaveBeenCalled()
    })

    it('highlights the key phrases in orange, as text only', async () => {
        api.askMatch.mockResolvedValue({
            ...ANSWER,
            answer: 'Saka scored early and Arsenal held on to win 2–1.',
            answer_segments: [
                { text: 'Saka', highlight: true },
                { text: ' scored early and Arsenal held on to win ', highlight: false },
                { text: '2–1', highlight: true },
                { text: '.', highlight: false },
            ],
        })
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'How did the match turn?' }))
        const log = await screen.findByRole('log')
        await waitFor(() => expect(log.querySelectorAll('mark')).toHaveLength(2))
        const marks = [...log.querySelectorAll('mark')]
        expect(marks.map((m) => m.textContent)).toEqual(['Saka', '2–1'])
        expect(marks[0].className).toContain('text-fi-highlight')
        expect(marks[0].closest('p').textContent).toBe(ANSWER.answer)
    })

    it('never renders HTML from an answer', async () => {
        api.askMatch.mockResolvedValue({
            ...ANSWER,
            answer: '<img src=x onerror=alert(1)> won <b>2–1</b>',
            answer_segments: [
                { text: '<img src=x onerror=alert(1)>', highlight: true },
                { text: ' won <b>2–1</b>', highlight: false },
            ],
        })
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'How did the match turn?' }))
        const log = await screen.findByRole('log')
        await waitFor(() => expect(log.querySelector('mark')).not.toBeNull())
        expect(log.querySelector('img')).toBeNull()
        expect(log.querySelector('b')).toBeNull()
        expect(log.querySelector('mark').textContent).toBe('<img src=x onerror=alert(1)>')
    })

    it('shows an older saved answer without segments as plain text', async () => {
        api.askMatch.mockResolvedValue({ ...ANSWER, cached: true }) // no answer_segments
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'How did the match turn?' }))
        const text = await screen.findByText(ANSWER.answer)
        expect(text.querySelector('mark')).toBeNull()
        expect(screen.getByText('Saved answer')).toBeTruthy()
    })

    it('keeps screen-reader text inside the answer log (no blank space below the page)', async () => {
        // jsdom has no layout: this checks the class that makes the log the containing block of the
        // absolutely positioned sr-only text; without it that text stretched the page (checked in a browser).
        renderPanel()
        fireEvent.click(await screen.findByRole('button', { name: 'How did the match turn?' }))
        const log = await screen.findByRole('log')
        expect(log.className.split(' ')).toEqual(expect.arrayContaining(['relative', 'overflow-y-auto']))
    })
})
