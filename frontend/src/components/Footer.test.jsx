// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import Footer from './Footer'

it('names ESPN among the data sources', () => {
    render(<Footer />, { wrapper: MemoryRouter })
    const link = screen.getByRole('link', { name: 'ESPN' })
    expect(link.getAttribute('href')).toBe('https://www.espn.com/soccer')
    expect(link.closest('li').textContent).toBe('ESPN · football headlines')
})
