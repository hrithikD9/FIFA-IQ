// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import AuthLayout from './AuthLayout'

const show = (props) => render(<MemoryRouter><AuthLayout title="Sign in" {...props} /></MemoryRouter>).container

// The test setup also fails on any request: the panel makes none.
it('has the drawing as decoration, and the logo as the way home', () => {
    const page = show()
    expect(screen.queryByRole('img')).toBeNull()
    expect(page.querySelector('picture img').getAttribute('alt')).toBe('')
    expect(page.querySelector('picture img').getAttribute('src')).toContain('330%20250%20400%20172') // the phone's drawing
    expect(page.querySelector('picture source').getAttribute('srcset')).toContain('0%200%20640%20900')
    expect(screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['FIFA-IQ', '/']])
    expect(screen.getAllByRole('heading')).toHaveLength(1)
})

it('has a lower band on the steps where people choose teams', () => {
    expect(show().firstChild.firstChild.className).toContain('h-[calc(168px+')
    expect(show({ wide: true }).firstChild.firstChild.className).toContain('h-[calc(72px+')
})
