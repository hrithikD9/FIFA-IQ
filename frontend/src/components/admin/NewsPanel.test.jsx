// @vitest-environment jsdom
import React from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { hideHeadline, loadNews, setNews } from '../../services/dashboardApi'
import { forgetStatus } from '../../services/publicApi'
import { asked, confirm, render } from '../../test/confirm'
import { story } from '../../test/news'
import NewsPanel from './NewsPanel'

vi.mock('../../services/dashboardApi', () => ({ hideHeadline: vi.fn(), loadNews: vi.fn(), setNews: vi.fn() }))
vi.mock('../../services/publicApi', () => ({ forgetStatus: vi.fn() }))

const LATEST = [story('Winger agrees a five-year deal', { topic: 'transfers', clubs: ['Barça'] }), story('A quiet day')]
const ESPN = { name: 'ESPN', at: '2027-01-01T10:00:00Z', headlines: 30, left_out: 0, zone: null, problem: null }
const DATA = { ready: true, on: false, sources: [ESPN], shown: 27, latest: LATEST }
const changed = vi.fn()
const reload = vi.fn()
const open = (data, query) => render(<NewsPanel query={{ data, error: null, reload, ...query }} onChanged={changed} />).container
const espn = (more) => open({ ...DATA, sources: [{ ...ESPN, ...more }] }).textContent

beforeEach(() => vi.resetAllMocks())

it('in demo mode, or before it is known, there is nothing', () => {
    expect(open({ ready: false }).textContent).toBe('')
    expect(open(null).textContent).toBe('')
    expect(open(null, { error: new Error('down') }).textContent).toContain('Couldn\'t load the news')
})

it('the switch is off at first, and is the only one', async () => {
    open(DATA)
    const one = screen.getByRole('switch') // throws if there are more
    expect(one.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('Switched off: only you see the headlines, here')).toBeTruthy()
    expect(screen.getByText('While News is off, it loads only when you press this.')).toBeTruthy()
    fireEvent.click(one)
    await waitFor(() => expect(changed).toHaveBeenCalledOnce())
    expect(setNews).toHaveBeenCalledWith(true)
    expect(forgetStatus).toHaveBeenCalledOnce()
    expect(one.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('It also loads by itself, about every 15 minutes.')).toBeTruthy()
})

it('a switch that couldn’t be saved goes back', async () => {
    setNews.mockRejectedValue(new Error('That didn’t work.'))
    open(DATA)
    fireEvent.click(screen.getByRole('switch'))
    expect((await screen.findByRole('alert')).textContent).toBe('That didn’t work.')
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
    expect(changed).not.toHaveBeenCalled()
})

it('says when ESPN last answered, with how many headlines, and what was wrong', () => {
    expect(espn()).toMatch(/ESPNLast answer .*2027.*: 30 headlines/)
    expect(espn({ headlines: 1, left_out: 3 })).toContain(': 1 headline, 3 more couldn’t be used')
    expect(espn({ at: null, headlines: 0, problem: 'ESPN didn’t answer in time.' })).toMatch(/No answer since the server started.*ESPN didn’t answer in time\./)
    expect(espn({ zone: 'Asia/Kolkata' })).toContain('Its times say EST, but only fit Asia/Kolkata.')
})

it('"Load now" works while News is off, and says if it can’t', async () => {
    open(DATA)
    fireEvent.click(screen.getByRole('button', { name: 'Load now' }))
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect((await screen.findByText(/^ESPN was asked again/)).className).toContain('text-fi-win')
    loadNews.mockRejectedValue(new Error('It was loaded a moment ago. Wait a minute.'))
    fireEvent.click(screen.getByRole('button', { name: 'Load now' }))
    expect((await screen.findByText(/^It was loaded a moment ago/)).className).toContain('text-fi-loss')
})

it('hides a headline after a question, for good', async () => {
    open({ ...DATA, on: true })
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('The latest 2 of 27')
    expect(screen.getByText('Winger agrees a five-year deal').closest('li').textContent).toMatch(/ESPN · .* · Transfers · Barça/)
    expect(screen.getByText('A quiet day').closest('li').textContent).toContain(' · No topic')
    const button = () => screen.getByRole('button', { name: 'Hide: A quiet day' })
    confirm.mockReturnValue(false)
    fireEvent.click(button())
    await waitFor(() => expect(asked).toHaveLength(1))
    expect(hideHeadline).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    fireEvent.click(button())
    await waitFor(() => expect(screen.queryByText('A quiet day')).toBeNull())
    expect(asked[1]).toEqual({ title: 'Hide this headline?', text: '“A quiet day” Nobody sees it any more. You can’t undo this.', action: 'Hide headline', danger: true })
    expect(hideHeadline).toHaveBeenCalledWith(LATEST[1].id)
    expect(changed).toHaveBeenCalledOnce()
})

it('says when the age of a headline isn’t known', () => {
    open({ ...DATA, latest: [{ ...LATEST[0], at: null }] })
    expect(screen.getByText('Winger agrees a five-year deal').closest('li').textContent).toContain('ESPN · Age not known · Transfers · Barça')
})

it('without headlines it says so', () => {
    expect(open({ ...DATA, latest: [], shown: 0 }).textContent).toContain('No headlines yet')
})
