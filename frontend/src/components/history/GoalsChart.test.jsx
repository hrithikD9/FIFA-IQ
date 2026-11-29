// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import GoalsChart from './GoalsChart'

const tournaments = [
    { year: 1954, hosts: ['Switzerland'], champion: 'West Germany', goals: 140, matches: 26, goals_per_match: 5.38 },
    { year: 2026, hosts: ['United States', 'Mexico', 'Canada'], champion: 'Spain', goals: 308, matches: 104, goals_per_match: 2.96 },
]

describe('GoalsChart', () => {
    it('labels the peak and has an accessible bar per tournament', () => {
        render(<GoalsChart tournaments={tournaments} average={2.84} />)
        expect(screen.getByRole('button', { name: '1954: 5.38 goals per match' })).toBeTruthy()
        expect(screen.getByText('Average 2.84')).toBeTruthy()
        expect(screen.getAllByText('5.38').length).toBeGreaterThan(0)
    })

    it('shows host and champion on hover', () => {
        render(<GoalsChart tournaments={tournaments} average={2.84} />)
        fireEvent.mouseEnter(screen.getByRole('button', { name: '2026: 2.96 goals per match' }))
        expect(screen.getByRole('tooltip').textContent).toContain('United States, Mexico, Canada')
        expect(screen.getByRole('tooltip').textContent).toContain('Champion: Spain')
    })
})
