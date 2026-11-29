// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import MatchupBuilder from './MatchupBuilder'

const setup = (props = {}) => {
    const handlers = {
        onHomeChange: vi.fn(),
        onAwayChange: vi.fn(),
        onSwap: vi.fn(),
        onNeutralChange: vi.fn(),
        onMatchTypeChange: vi.fn(),
        onPredict: vi.fn(),
    }
    render(
        <MatchupBuilder
            teams={['Argentina', 'Brazil', 'Spain']}
            badges={(name) => (name ? { crest: null, tla: name.slice(0, 3).toUpperCase() } : null)}
            home=""
            away=""
            neutral={false}
            matchType="friendly"
            computing={false}
            canPredict={false}
            {...handlers}
            {...props}
        />,
    )
    return handlers
}

describe('MatchupBuilder', () => {
    it('disables Predict until two teams are picked', () => {
        setup()
        expect(screen.getByRole('button', { name: /predict outcome/i }).disabled).toBe(true)
    })

    it('predicts, swaps and changes team', async () => {
        const h = setup({ home: 'Spain', away: 'Brazil', canPredict: true })
        await userEvent.click(screen.getByRole('button', { name: /predict outcome/i }))
        await userEvent.click(screen.getByRole('button', { name: /swap home and away/i }))
        await userEvent.selectOptions(screen.getByLabelText('Home team'), 'Argentina')
        expect(h.onPredict).toHaveBeenCalledOnce()
        expect(h.onSwap).toHaveBeenCalledOnce()
        expect(h.onHomeChange).toHaveBeenCalledWith('Argentina')
    })

    it('cannot pick the same team on both sides', () => {
        setup({ home: 'Spain', away: 'Brazil' })
        const awayOptions = screen.getByLabelText('Away team').querySelectorAll('option')
        expect([...awayOptions].find((o) => o.value === 'Spain').disabled).toBe(true)
    })

    it('switches venue and match type', async () => {
        const h = setup({ home: 'Spain', away: 'Brazil' })
        await userEvent.click(screen.getByRole('radio', { name: /neutral venue/i }))
        await userEvent.selectOptions(screen.getByLabelText('Match type'), 'world_cup')
        expect(h.onNeutralChange).toHaveBeenCalledWith(true)
        expect(h.onMatchTypeChange).toHaveBeenCalledWith('world_cup')
        expect(screen.getByText('Spain gets home advantage.')).toBeTruthy()
    })

    it('shows a running state', () => {
        setup({ home: 'Spain', away: 'Brazil', canPredict: true, computing: true })
        expect(screen.getByRole('button', { name: /running the model/i }).disabled).toBe(true)
    })
})
