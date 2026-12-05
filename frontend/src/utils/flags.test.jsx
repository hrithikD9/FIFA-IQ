// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CrestBadge, Flag } from '../components/football/ui'
import { flagUrl } from './flags'

describe('flagUrl', () => {
    it('covers dataset, football-data and historic spellings', () => {
        expect(flagUrl('Brazil')).toBe('https://flagcdn.com/br.svg')
        expect(flagUrl('England')).toBe('https://flagcdn.com/gb-eng.svg')
        expect(flagUrl('Georgia')).toBe('https://flagcdn.com/ge.svg') // the country, not the US state
        expect(flagUrl('Congo DR')).toBe(flagUrl('DR Congo'))
        expect(flagUrl('Curacao')).toBe(flagUrl('Curaçao'))
        expect(flagUrl("Côte d'Ivoire")).toBe(flagUrl('Ivory Coast'))
        expect(flagUrl('West Germany')).toBe(flagUrl('Germany'))
        expect(flagUrl('German DR')).toMatch(/^https:\/\/upload\.wikimedia\.org\/.+\/120px-Flag_of_East_Germany\.svg\.png$/)
        expect(flagUrl('Soviet Union')).toContain('Flag_of_the_Soviet_Union')
    })

    it('returns null for unknown names', () => {
        expect(flagUrl('Republic of St. Pauli')).toBeNull()
        expect(flagUrl('')).toBeNull()
        expect(flagUrl(undefined)).toBeNull()
    })
})

describe('flag components', () => {
    it('Flag falls back to a code badge when there is no flag or it fails to load', () => {
        const { container, rerender } = render(<Flag name="Spain" />)
        const img = container.querySelector('img')
        expect(img.getAttribute('src')).toBe('https://flagcdn.com/es.svg')
        fireEvent.error(img)
        expect(container.querySelector('img')).toBeNull()
        expect(container.textContent).toBe('SPA')
        rerender(<Flag name="Republic of St. Pauli" />)
        expect(container.textContent).toBe('ROS')
    })

    it('CrestBadge uses the crest, then the national flag, then the code', () => {
        const { container } = render(<CrestBadge team={{ name: 'Argentina', crest: 'https://crests/762.png', tla: 'ARG' }} />)
        const img = () => container.querySelector('img')
        expect(img().getAttribute('src')).toBe('https://crests/762.png')
        fireEvent.error(img())
        expect(img().getAttribute('src')).toBe('https://flagcdn.com/ar.svg')
        fireEvent.error(img())
        expect(img()).toBeNull()
        expect(container.textContent).toBe('ARG')
    })
})
