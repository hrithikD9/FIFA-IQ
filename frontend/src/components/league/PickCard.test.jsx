// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import PickCard from './PickCard'

const fixture = {
    match: {
        id: 1,
        utc_date: '2099-01-01T19:00:00Z',
        competition: { name: 'La Liga' },
        home_team: { id: 81, name: 'Barcelona' },
        away_team: { id: 86, name: 'Real Madrid' },
    },
    you: { pick: 'home', score: null },
    model: null,
}

it('draws a tick next to "Saved" once the pick is saved', async () => {
    const onSave = vi.fn(async () => {})
    render(<PickCard fixture={fixture} onSave={onSave} />)
    expect(document.querySelector('.fi-tick')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Update pick' }))
    const saved = await screen.findByText('Saved')
    expect(saved.querySelector('svg.fi-tick[aria-hidden=true] path')).toBeTruthy()
})

it('shows no tick when saving fails', async () => {
    render(<PickCard fixture={fixture} onSave={async () => Promise.reject(new Error('Picks are locked.'))} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update pick' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Picks are locked.')
    expect(document.querySelector('.fi-tick')).toBeNull()
})

it('draws the tick once, in under half a second, and not with reduced motion', () => {
    const css = readFileSync('src/index.css', 'utf8')
    const [, ms, rest] = css.match(/\.fi-tick path \{[^}]*animation: fi-tick (\d+)ms([^;]*);/)
    expect(Number(ms)).toBeLessThan(500)
    expect(rest).not.toContain('infinite')
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toMatch(/^[^}]*\.fi-tick path \{\s*animation: none;/)
})
