// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PickCard from './PickCard'

const NOW = Date.parse('2026-12-08T12:00:00Z')
const match = {
    id: 1,
    utc_date: '2026-12-10T20:00:00Z',
    competition: { code: 'PD', name: 'La Liga' },
    home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça', tla: 'FCB', crest: 'https://crests/81.png' },
    away_team: { id: 559, name: 'Sevilla FC', short_name: 'Sevilla', tla: 'SEV' },
}
const model = { pick: 'home', score: { home: 2, away: 0 }, points: null, probabilities: { home: 0.62, draw: 0.23, away: 0.15 }, explanation: 'Barça are rated 1720 on club Elo against 1540.' }
const show = (more = {}, props = {}) => {
    const onSave = vi.fn(async () => {})
    const { container } = render(<PickCard fixture={{ match, you: null, model, ...more }} onSave={onSave} now={NOW} {...props} />)
    return { onSave, container }
}
const goals = () => ['Barça goals', 'Sevilla goals'].map((name) => screen.getByLabelText(name).value)
const click = (name) => userEvent.click(screen.getByRole('button', { name }))
const chosen = () => screen.getAllByRole('radio').filter((r) => r.checked).map((r) => r.value)
const save = () => click(/pick$/)

describe('the score', () => {
    it('is typed, and gives the result that follows from it', async () => {
        const { onSave } = show()
        await userEvent.type(screen.getByLabelText('Barça goals'), '1')
        expect(goals()).toEqual(['1', '0'])
        await userEvent.type(screen.getByLabelText('Sevilla goals'), '1')
        expect(goals()).toEqual(['1', '1'])
        expect(chosen()).toEqual(['draw'])
        await save()
        expect(onSave).toHaveBeenCalledWith({ matchId: 1, pick: 'draw', homeGoals: 1, awayGoals: 1 })
        expect(await screen.findByText('Saved')).toBeTruthy()
    })

    it('goes up and down with the buttons, and the first step fills the other side with 0', async () => {
        show()
        await click('Sevilla: one goal more')
        expect(goals()).toEqual(['0', '1'])
        expect(chosen()).toEqual(['away'])
        await click('Barça: one goal more')
        await click('Barça: one goal more')
        expect(goals()).toEqual(['2', '1'])
        expect(chosen()).toEqual(['home'])
        expect(screen.getByText('Barça 2, Sevilla 1').getAttribute('role')).toBe('status')
        await click('Barça: one goal less')
        expect(goals()).toEqual(['1', '1'])
        expect(chosen()).toEqual(['draw'])
    })

    it('starts at 0–0 with a minus', async () => {
        show()
        await click('Barça: one goal less')
        expect(goals()).toEqual(['0', '0'])
    })

    it('stays between 0 and 20, and a button at its end keeps the focus', async () => {
        show({ you: { pick: 'home', score: { home: 20, away: 0 } } })
        const [more, less] = [screen.getByRole('button', { name: 'Barça: one goal more' }), screen.getByRole('button', { name: 'Sevilla: one goal less' })]
        for (const button of [more, less]) {
            await userEvent.click(button)
            expect(button.getAttribute('aria-disabled')).toBe('true')
            expect(document.activeElement).toBe(button)
        }
        expect(goals()).toEqual(['20', '0'])
        for (const [typed, kept] of [['99', '20'], ['-3', '0'], ['2.7', '2']]) {
            fireEvent.change(screen.getByLabelText('Sevilla goals'), { target: { value: typed } })
            expect(goals()).toEqual(['20', kept])
        }
    })

    it('is never half a score: a side left empty becomes 0', async () => {
        show({ you: { pick: 'home', score: { home: 2, away: 1 } } })
        await userEvent.clear(screen.getByLabelText('Barça goals'))
        expect(goals()).toEqual(['', '1'])
        await userEvent.tab()
        expect(goals()).toEqual(['0', '1'])
        expect(chosen()).toEqual(['away'])
    })

    it('can be cleared: the result stays, and the keyboard keeps its place', async () => {
        const { onSave } = show({ you: { pick: 'home', score: { home: 2, away: 1 } } })
        await click('Clear the score')
        expect(goals()).toEqual(['', ''])
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Barça: one goal more' }))
        expect(screen.queryByRole('button', { name: 'Clear the score' })).toBeNull()
        expect(screen.getByText('The exact score is optional')).toBeTruthy()
        await save()
        expect(onSave).toHaveBeenCalledWith({ matchId: 1, pick: 'home', homeGoals: null, awayGoals: null })
    })

    it('goes away when a result is chosen that it does not match, and stays when it does', async () => {
        show({ you: { pick: 'home', score: { home: 2, away: 1 } } })
        await userEvent.click(screen.getByRole('radio', { name: /^Barça win/ }))
        expect(goals()).toEqual(['2', '1'])
        await userEvent.click(screen.getByRole('radio', { name: /^Draw/ }))
        expect(goals()).toEqual(['', ''])
    })
})

describe('the result', () => {
    it("has the model's chance in words and as a bar, its own pick marked, and a tick on yours", async () => {
        const { container } = show()
        expect(screen.getAllByRole('radio').map((r) => r.closest('label').querySelector('.sr-only:not(input)').textContent)).toEqual([
            'Barça win, the model’s chance 62%, the model’s pick',
            'Draw, the model’s chance 23%',
            'Sevilla win, the model’s chance 15%',
        ])
        expect([...container.querySelectorAll('[data-bar]')].map((b) => b.style.width)).toEqual(['62%', '23%', '15%'])
        const labels = [...container.querySelectorAll('label')]
        expect(labels.map((l) => l.textContent.includes('IQ'))).toEqual([true, false, false])
        expect(screen.getByText('Bars: the model’s chances')).toBeTruthy()
        expect(container.querySelector('[data-chosen]')).toBeNull()
        await userEvent.click(screen.getByRole('radio', { name: /^Sevilla win/ }))
        expect(labels.map((l) => Boolean(l.querySelector('[data-chosen]')))).toEqual([false, false, true])
    })

    it('is chosen with the keyboard', async () => {
        vi.stubGlobal('CSS', { escape: (text) => text }) // not in jsdom, needed by user-event
        show({ you: { pick: 'draw', score: null } })
        screen.getByRole('radio', { name: /^Draw/ }).focus()
        await userEvent.keyboard('{ArrowRight}')
        expect(chosen()).toEqual(['away'])
        expect(screen.getByRole('radiogroup', { name: 'Your result' })).toBeTruthy()
        vi.unstubAllGlobals()
    })

    it('has to be chosen before saving; a score is not needed', async () => {
        const { onSave } = show()
        expect(screen.getByRole('button', { name: 'Save pick' }).disabled).toBe(true)
        await userEvent.click(screen.getByRole('radio', { name: /^Sevilla win/ }))
        await save()
        expect(onSave).toHaveBeenCalledWith({ matchId: 1, pick: 'away', homeGoals: null, awayGoals: null })
    })
})

describe('the model', () => {
    it('says its pick, score and reason', () => {
        const { container } = show()
        expect(container.querySelector('[data-tour="league-model"]').textContent).toBe('IQThe model says Barça, 2–0. Barça are rated 1720 on club Elo against 1540.')
        expect(screen.getByText('3 points for the exact score, 1 for the right result')).toBeTruthy()
    })

    it('can say a draw', () => {
        show({ model: { ...model, pick: 'draw', score: { home: 1, away: 1 } } })
        expect(screen.getByText('The model says draw, 1–1.')).toBeTruthy()
    })

    it('without a pick: no chances, no bars, and you can still pick', async () => {
        const { container, onSave } = show({ model: null })
        expect(screen.getByText("The model hasn't picked this match yet.")).toBeTruthy()
        expect(container.querySelector('[data-bar], [data-tour="league-model"]')).toBeNull()
        expect(container.textContent).not.toMatch(/%|Bars/)
        await userEvent.click(screen.getByRole('radio', { name: 'Barça win' }))
        await save()
        expect(onSave).toHaveBeenCalledTimes(1)
    })
})

describe('a match that has kicked off', () => {
    it('is locked, with the pick still shown', () => {
        show({ match: { ...match, utc_date: '2026-12-08T11:00:00Z' }, you: { pick: 'home', score: { home: 2, away: 1 } } })
        expect(screen.getByText('Picks locked')).toBeTruthy()
        expect(goals()).toEqual(['2', '1'])
        expect(chosen()).toEqual(['home'])
        for (const control of [...screen.getAllByRole('button'), ...screen.getAllByRole('radio'), ...screen.getAllByRole('spinbutton')]) expect(control.disabled).toBe(true)
        expect(screen.queryByRole('button', { name: 'Clear the score' })).toBeNull()
    })
})

describe('saving', () => {
    const you = { pick: 'home', score: null }

    it('draws a tick next to "Saved", said by screen readers', async () => {
        show({ you })
        expect(document.querySelector('.fi-tick')).toBeNull()
        await click('Update pick')
        const saved = await screen.findByText('Saved')
        expect(saved.querySelector('svg.fi-tick[aria-hidden=true] path')).toBeTruthy()
        expect(saved.closest('[role="status"]')).toBeTruthy()
    })

    it("shows the server's reason when it fails, without a tick, and can be tried again", async () => {
        const onSave = vi.fn().mockRejectedValueOnce(new Error('Picks are locked.')).mockResolvedValueOnce()
        show({ you }, { onSave })
        await click('Update pick')
        expect((await screen.findByRole('alert')).textContent).toBe('Picks are locked.')
        expect(document.querySelector('.fi-tick')).toBeNull()
        await click('Update pick')
        expect(await screen.findByText('Saved')).toBeTruthy()
        expect(screen.queryByRole('alert')).toBeNull()
    })

    describe('"Not saved yet"', () => {
        const kept = { pick: 'home', score: { home: 2, away: 1 } }
        const said = () => document.querySelector('[data-saving]').textContent
        const more = () => click('Sevilla: one goal more')
        const less = () => click('Sevilla: one goal less')
        const choose = (name) => userEvent.click(screen.getByRole('radio', { name }))

        it('takes the place of "Saved" when the score or the result is changed again', async () => {
            show({ you: kept })
            expect(said()).toBe('')
            await save()
            expect(said().trim()).toBe('Saved')
            await more()
            expect(said()).toBe('Not saved yet')
            expect(screen.getByText('Not saved yet').className).toBe('text-fi-muted')
            expect(document.querySelector('.fi-tick')).toBeNull()
            await save()
            expect(said().trim()).toBe('Saved')
            await choose(/^Sevilla win/)
            expect(said()).toBe('Not saved yet')
        })

        it('takes the place of an old error', async () => {
            show({ you: kept }, { onSave: vi.fn().mockRejectedValue(new Error('Could not save.')) })
            await more()
            await save()
            expect(said()).toBe('Could not save.')
            await more()
            expect(said()).toBe('Not saved yet')
            expect(screen.queryByRole('alert')).toBeNull()
        })

        it('goes away when everything is as it was saved, from before or just now', async () => {
            show({ you: kept })
            await more()
            await less()
            expect(said()).toBe('')
            await click('Clear the score')
            expect(said()).toBe('Not saved yet') // the same result, but without the score
            await save()
            await more()
            expect(said()).toBe('Not saved yet')
            await choose(/^Barça win/)
            expect(said()).toBe('')
        })

        it('"Saved" stays when nothing really changes', async () => {
            show({ you: kept })
            await save()
            fireEvent.change(screen.getByLabelText('Barça goals'), { target: { value: '02' } })
            await choose(/^Barça win/)
            expect(said().trim()).toBe('Saved')
        })

        it('without a saved pick, shows once a result is chosen', async () => {
            show()
            expect(said()).toBe('')
            await choose(/^Draw/)
            expect(said()).toBe('Not saved yet')
        })

        it('is said once: the text screen readers follow stays the same at every further tap', async () => {
            show({ you: kept })
            const region = document.querySelector('[data-saving] [role="status"]') // there before it has a text
            const texts = []
            const watch = new MutationObserver(() => texts.push(region.textContent))
            watch.observe(region, { childList: true, characterData: true, subtree: true })
            await more()
            await more()
            await more()
            await choose(/^Draw/)
            watch.disconnect()
            expect(texts).toEqual(['Not saved yet'])
        })

        it('a change made while saving is not shown as saved when the answer comes', async () => {
            let answer
            const onSave = vi.fn(() => new Promise((resolve) => (answer = resolve)))
            show({ you: kept }, { onSave })
            await more() // 2–2
            await save()
            await more() // 2–3
            await act(async () => answer())
            expect(onSave).toHaveBeenCalledWith({ matchId: 1, pick: 'draw', homeGoals: 2, awayGoals: 2 })
            expect(said()).toBe('Not saved yet')
            await less() // what was sent
            expect(said()).toBe('')
        })

        it('changed back to the old pick while saving: that one is not saved any more', async () => {
            let answer
            show({ you: kept }, { onSave: () => new Promise((resolve) => (answer = resolve)) })
            await more()
            await save()
            await less()
            await act(async () => answer())
            expect(said()).toBe('Not saved yet')
        })
    })

    it('draws the tick once, in under half a second, and not with reduced motion', () => {
        const css = readFileSync('src/index.css', 'utf8')
        const [, ms, rest] = css.match(/\.fi-tick path \{[^}]*animation: fi-tick (\d+)ms([^;]*);/)
        expect(Number(ms)).toBeLessThan(500)
        expect(rest).not.toContain('infinite')
        const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
        expect(reduced).toMatch(/^[^}]*\.fi-tick path \{\s*animation: none;/)
    })
})

describe('names and crests', () => {
    afterEach(() => vi.restoreAllMocks())

    it('shows the real crests, and letters for a team without one', () => {
        const { container } = show()
        expect(container.querySelector('img[src="https://crests/81.png"]')).toBeTruthy()
        expect(container.textContent).toContain('SEV')
    })

    it('a name that does not fit in its choice becomes crest and code, with the full name for screen readers', () => {
        const long = { id: 18, name: 'Borussia Mönchengladbach', short_name: "M'gladbach", tla: 'BMG', crest: 'https://crests/18.png' }
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () {
            return this.textContent.length * 8
        })
        vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(100)
        const { container } = show({ match: { ...match, home_team: long } })
        const [home, , away] = container.querySelectorAll('label')
        expect(home.querySelector('[data-code]').textContent).toContain('BMG')
        expect(home.querySelector('[data-code] img')).toBeTruthy()
        expect(home.querySelector('[data-full]').className).toContain('invisible')
        expect(screen.getByRole('radio', { name: /^M'gladbach win/ })).toBeTruthy()
        expect(away.querySelector('[data-code]')).toBeNull()
    })
})
