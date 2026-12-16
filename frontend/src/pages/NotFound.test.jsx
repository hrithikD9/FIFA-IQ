// @vitest-environment jsdom
import React from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import NotFound from './NotFound'

describe('NotFound', () => {
    it('shows a message and a way home for an unknown address', () => {
        render(
            <MemoryRouter initialEntries={['/no-such-page']}>
                <Routes>
                    <Route path="*" element={<NotFound />} />
                </Routes>
            </MemoryRouter>,
        )
        expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy()
        expect(screen.getByRole('link', { name: 'Go to the homepage' }).getAttribute('href')).toBe('/')
    })
})
