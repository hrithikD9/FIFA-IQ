// @vitest-environment jsdom
import React, { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import CompareModal from './CompareModal'

vi.mock('../../services/footballApi', () => ({
    fetchPlayer: vi.fn(() => new Promise(() => {})),
    searchPlayers: vi.fn(),
    fetchPlayerPhotos: vi.fn(async () => ({ photos: {}, pending: 0 })),
}))

const Harness = () => {
    const [open, setOpen] = useState(false)
    return (
        <MemoryRouter>
            <button type="button" onClick={() => setOpen(true)}>
                Compare players
            </button>
            <CompareModal open={open} onClose={() => setOpen(false)} suggestions={[]} />
        </MemoryRouter>
    )
}

describe('CompareModal', () => {
    it('opens as a dialog and closes with Escape, the close button or the backdrop', () => {
        render(<Harness />)
        expect(screen.queryByRole('dialog')).toBeNull() // hidden while closed

        const open = () => fireEvent.click(screen.getByRole('button', { name: 'Compare players' }))
        open()
        const dialog = screen.getByRole('dialog', { name: 'Player comparison' })
        expect(document.activeElement).toBe(dialog)
        expect(document.body.style.overflow).toBe('hidden')

        fireEvent.keyDown(document, { key: 'Escape' })
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(document.body.style.overflow).toBe('')

        open()
        fireEvent.click(screen.getByRole('button', { name: 'Close comparison' }))
        expect(screen.queryByRole('dialog')).toBeNull()

        open()
        fireEvent.click(screen.getByTestId('compare-backdrop'))
        expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('lets an open search list take Escape first', () => {
        render(<Harness />)
        fireEvent.click(screen.getByRole('button', { name: 'Compare players' }))
        const [input] = screen.getAllByRole('combobox', { name: 'Search players' })
        fireEvent.change(input, { target: { value: 'pe' } })
        fireEvent.keyDown(input, { key: 'Escape' })
        expect(screen.getByRole('dialog')).toBeTruthy()
        fireEvent.keyDown(input, { key: 'Escape' })
        expect(screen.queryByRole('dialog')).toBeNull()
    })
})
