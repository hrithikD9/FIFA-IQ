// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import HighlightsCarousel from './HighlightsCarousel'

const team = (id, name) => ({ id, name, short_name: name, tla: name.slice(0, 3).toUpperCase(), crest: null })
const BARCA = team(81, 'Barcelona')
const MADRID = team(86, 'Real Madrid')

const summary = {
    data: {
        example: {
            title: '2026 FIFA World Cup final',
            date: '2026-07-19',
            home_team: 'Spain',
            away_team: 'Argentina',
            prediction: { home: 0.37, draw: 0.29, away: 0.34 },
            result: { home: 1, away: 0 },
            factors: { elo_home: 2300, elo_away: 2274, ppg_home: 2.4, ppg_away: 3 },
        },
    },
}

const next = {
    id: 2,
    utc_date: '2026-12-07T20:00:00Z',
    status: 'scheduled',
    competition: { code: 'PD', name: 'Primera Division' },
    home_team: MADRID,
    away_team: BARCA,
    score: {},
}

const highlights = {
    data: {
        featured: {
            team: BARCA,
            next_match: next,
            last_match: null,
            form: ['W', 'D'],
            table: { position: 1, of: 20, points: 40, league: 'PD', league_name: 'Primera Division' },
        },
        big_matches: [{ match: next, home_place: { position: 2, league: 'PD' }, away_place: { position: 1, league: 'PD' } }],
        top_scorers: [
            { player: { id: 10, name: 'Erling Haaland' }, photo_url: 'https://img/haaland.png', team: team(65, 'Man City'), competition: { name: 'Premier League' }, goals: 15, played: 14 },
        ],
    },
}

const renderCarousel = (props = {}) =>
    render(
        <MemoryRouter>
            <HighlightsCarousel summary={summary} highlights={highlights} {...props} />
        </MemoryRouter>,
    )

// The progress fill's animation ending is what moves to the next slide.
const fillProgress = () => fireEvent.animationEnd(screen.getByTestId('slide-progress'))

const activeSlide = () => screen.getAllByRole('group', { hidden: true }).find((el) => el.getAttribute('aria-hidden') === 'false')

describe('HighlightsCarousel', () => {
    it.each(['deck', 'slide'])('rotates through every highlight (%s)', (variant) => {
        renderCarousel({ variant })
        expect(activeSlide().getAttribute('aria-label')).toBe('1 of 4: Model check')
        fillProgress()
        expect(activeSlide().getAttribute('aria-label')).toBe('2 of 4: Featured club')
        expect(activeSlide().textContent).toContain('1st of 20')
        fillProgress()
        expect(activeSlide().textContent).toContain('Big matches this week')
        fillProgress()
        expect(activeSlide().textContent).toContain('Erling Haaland')
        fillProgress()
        expect(activeSlide().getAttribute('aria-label')).toBe('1 of 4: Model check')
    })

    it('deck: the front card flicks away and the next rises; going back flies the card in', () => {
        renderCarousel({ variant: 'deck' })
        const slide = (n) => screen.getAllByRole('group', { hidden: true })[n]
        expect([0, 1, 2, 3].map((n) => slide(n).dataset.deckPos)).toEqual(['0', '1', '2', '3'])
        fillProgress()
        expect(slide(0).className).toContain('fi-deck-out') // the model check leaves
        expect(slide(1).dataset.deckPos).toBe('0')
        fireEvent.animationEnd(slide(0))
        expect(slide(0).className).not.toContain('fi-deck-out')
        expect(slide(0).dataset.deckPos).toBe('3') // now at the back
        fireEvent.click(screen.getByRole('button', { name: 'Previous highlight' }))
        expect(slide(0).className).toContain('fi-deck-in')
    })

    it('slide: new content comes in from the side it is coming from', () => {
        renderCarousel({ variant: 'slide' })
        expect(activeSlide().className).toContain('fi-slide-next')
        fireEvent.click(screen.getByRole('button', { name: 'Previous highlight' }))
        expect(activeSlide().className).toContain('fi-slide-prev')
    })

    it('jumps with the dots and arrows, links to the pages, and pauses on hover', () => {
        renderCarousel()
        fireEvent.click(screen.getByRole('tab', { name: 'Top scorers' }))
        expect(activeSlide().querySelector('a[href="/players/10?team=65"]')).toBeTruthy()
        expect(activeSlide().querySelector('img[src="https://img/haaland.png"]')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Next highlight' }))
        expect(activeSlide().getAttribute('aria-label')).toBe('1 of 4: Model check')
        fireEvent.click(screen.getByRole('button', { name: 'Previous highlight' }))
        expect(activeSlide().querySelector('a[href="/teams/81"]')).toBeNull()
        expect(activeSlide().querySelector('a[href="/players/10?team=65"]')).toBeTruthy()


        const region = screen.getByRole('region', { name: 'Highlights' })
        fireEvent.mouseEnter(region)
        expect(screen.getByTestId('slide-progress').style.animationPlayState).toBe('paused')
        fireEvent.mouseLeave(region)
        expect(screen.getByTestId('slide-progress').style.animationPlayState).toBe('running')
    })

    it('shows only the model check while highlights are unavailable', () => {
        renderCarousel({ highlights: { data: { featured: null, big_matches: null, top_scorers: null } } })
        expect(activeSlide().getAttribute('aria-label')).toBe('1 of 1: Model check')
        expect(screen.queryByRole('tab')).toBeNull()
    })
})
