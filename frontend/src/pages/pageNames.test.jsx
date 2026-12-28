// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { pwaOptions } from '../../pwa.config'
import { usePageTitle } from '../hooks/usePageTitle'
import NotFound from './NotFound'

const root = path.resolve(import.meta.dirname, '../..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

afterEach(cleanup)

describe('the name in the browser tab', () => {
    it('is there only with the data, follows it, and never stays', () => {
        const { rerender, unmount } = renderHook(({ name }) => usePageTitle(name), { initialProps: { name: undefined } })
        expect(document.title).toBe('FIFA-IQ')
        rerender({ name: 'Pedri' })
        expect(document.title).toBe('Pedri · FIFA-IQ')
        rerender({ name: undefined }) // another player, still loading
        expect(document.title).toBe('FIFA-IQ')
        rerender({ name: 'Gavi' })
        unmount()
        expect(document.title).toBe('FIFA-IQ')
    })

    it('is set by the page that is shown', async () => {
        await act(async () => render(<MemoryRouter><NotFound /></MemoryRouter>))
        expect(document.title).toBe('Page not found · FIFA-IQ')
    })

    it('is given by every page of App.jsx, each its own', () => {
        const pages = [...read('src/App.jsx').matchAll(/^import (\w+).* from '\.\/pages\/(\w+)'/gm)].map((m) => m[2])
        expect(pages.length).toBeGreaterThan(20)
        const names = pages.map((page) => [page, /usePageTitle\(([^)]+)\)/.exec(read(`src/pages/${page}.jsx`))?.[1] ?? /<LegalPage title="([^"]+)"/.exec(read(`src/pages/${page}.jsx`))?.[1]])
        expect(names.filter(([, name]) => !name).map(([page]) => page)).toEqual(['Home']) // only "FIFA-IQ"
        const fixed = names.map(([, name]) => name).filter((name) => name?.startsWith("'"))
        expect(new Set(fixed).size).toBe(fixed.length)
    })
})

describe('a shared link', () => {
    const page = new DOMParser().parseFromString(read('index.html'), 'text/html')
    const tag = (name) => page.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.content
    const TEXT = 'Live scores, fixtures, teams and players, plus a model that forecasts national-team matches.'

    it('has a title, a description and a picture', () => {
        expect(['og:title', 'twitter:title'].map(tag)).toEqual(['FIFA-IQ', 'FIFA-IQ'])
        expect(['description', 'og:description', 'twitter:description'].map(tag)).toEqual([TEXT, TEXT, TEXT])
        expect(['og:image', 'twitter:image'].map(tag)).toEqual(Array(2).fill('https://fifa-iq.vercel.app/share.png'))
        expect(tag('twitter:card')).toBe('summary_large_image')
    })

    it('has the size that the picture really has', () => {
        const png = fs.readFileSync(path.join(root, 'public/share.png'))
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
        expect(['og:image:width', 'og:image:height'].map(tag)).toEqual(['1200', '630'])
    })

    it('the service worker doesn’t store the picture in advance', () => expect(pwaOptions({}).workbox.globIgnores).toContain('share.png'))
})
