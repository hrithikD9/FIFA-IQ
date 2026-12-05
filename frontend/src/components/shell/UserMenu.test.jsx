// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import UserMenu from './UserMenu'

const logout = vi.fn(async () => {})
vi.mock('../../context/useAuth', () => ({
    useAuth: () => ({ user: { fullName: 'Test Fan', email: 'fan@example.com' }, logout }),
}))

const renderMenu = () =>
    render(
        <MemoryRouter initialEntries={['/']}>
            <Routes>
                <Route path="/" element={<UserMenu />} />
                <Route path="/profile" element={<p>Profile page</p>} />
                <Route path="/login" element={<p>Login page</p>} />
            </Routes>
        </MemoryRouter>,
    )

const avatar = () => screen.getByRole('button', { name: 'Account: Test Fan' })

describe('UserMenu', () => {
    it('opens a menu with My profile and Log out, and closes on Escape', () => {
        renderMenu()
        expect(screen.queryByRole('menu')).toBeNull()
        fireEvent.click(avatar())
        expect(avatar().getAttribute('aria-expanded')).toBe('true')
        const items = screen.getAllByRole('menuitem')
        expect(items.map((i) => i.textContent.trim())).toEqual(['My profile', 'Log out'])
        expect(document.activeElement).toBe(items[0])
        fireEvent.keyDown(items[0], { key: 'ArrowDown' })
        expect(document.activeElement).toBe(items[1])
        fireEvent.keyDown(document, { key: 'Escape' })
        expect(screen.queryByRole('menu')).toBeNull()
        expect(document.activeElement).toBe(avatar())
    })

    it('opens the profile page', () => {
        renderMenu()
        fireEvent.click(avatar())
        fireEvent.click(screen.getByRole('menuitem', { name: 'My profile' }))
        expect(screen.getByText('Profile page')).toBeTruthy()
    })

    it('logs out and goes to the login page', async () => {
        renderMenu()
        fireEvent.click(avatar())
        fireEvent.click(screen.getByRole('menuitem', { name: 'Log out' }))
        expect(await screen.findByText('Login page')).toBeTruthy()
        expect(logout).toHaveBeenCalledTimes(1)
    })

    it('closes when clicking elsewhere', async () => {
        renderMenu()
        fireEvent.click(avatar())
        fireEvent.mouseDown(document.body)
        await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    })
})
