// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ModelBadge } from './MatchPrediction'

const model = { name: 'Deep learning model (MLP)', kind: 'deep-learning', version: 'dl-1.0', description: 'Trained.' }

describe('ModelBadge', () => {
    it('shows how current the model data is', () => {
        render(<ModelBadge model={model} dataUpTo="2026-12-01" />)
        const expected = new Date('2026-12-01T12:00:00Z').toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
        })
        expect(screen.getByText(`Model data up to ${expected}`)).toBeTruthy()
    })

    it('leaves the line out when the date is unknown', () => {
        render(<ModelBadge model={model} dataUpTo={null} />)
        expect(screen.queryByText(/Model data up to/)).toBeNull()
    })
})
