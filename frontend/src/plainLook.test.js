import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// Flat colours and plain icons: no sparkles, gradient text, gradient buttons or blurry glows. Decoration like that makes the site look generated.
const DECORATION = /[^\s'"`<>{}]*(?:gradient|\bbg-(?:linear|radial|conic)-|bg-clip-text|text-transparent|blur-[23]xl|sparkle|✨)[^\s'"`<>{}]*/gi

const found = (code) => code.match(DECORATION) ?? []

// The gradients that stay. A new one must be added here on purpose: a photo's overlay or a club's own colours, never a button or a text.
const KEPT = {
    './index.css': ['linear-gradient(90deg,'], // loading skeletons
    './components/community/roomLook.js': ['linear-gradient(90deg,', 'linear-gradient(90deg,'], // the clubs' colours in chat rooms
    './components/fans/FanCard.jsx': [
        'bg-[linear-gradient(90deg,var(--card-tint))]',
        'bg-[linear-gradient(90deg,var(--club-band))]',
        'bg-[linear-gradient(to_bottom,transparent_25%,var(--color-fi-surface)),linear-gradient(90deg,var(--card-tint))]',
    ],
    './components/football/MatchDetails.jsx': ['bg-[linear-gradient(180deg,#14301f_0%,#173a25_50%,#14301f_100%)]'], // the pitch
    './components/history/HistoryShowcase.jsx': ['bg-linear-to-t', 'bg-linear-to-t'], // the year and the stadium's name on a photo
    './components/home/OnThisDay.jsx': ['bg-linear-to-br'], // the card's tint
    './components/news/Tile.jsx': ['bg-[linear-gradient(180deg,rgba(9,20,14,.35),rgba(9,20,14,.12)_28%)]', 'bg-[linear-gradient(180deg,transparent,rgba(9,20,14,.94)_88px)]'], // a headline on our goal drawing
    './components/notifications/WeeklyEmailBox.jsx': ['linear-gradient(135deg,'], // the club's colours behind the example
    './pages/LegacyTimelinePage.jsx': ['bg-linear-to-r'], // the headline on a photo
    './pages/TeamDetails.jsx': ['bg-[linear-gradient(90deg,var(--club-band))]'],
}

const files = import.meta.glob(['./**/*.{js,jsx}', '!./**/*.test.{js,jsx}'], { query: '?raw', import: 'default', eager: true })
files['./index.css'] = readFileSync(new URL('./index.css', import.meta.url), 'utf8') // Vitest imports CSS files as empty

it('the site has no decoration other than the gradients that stay', () => {
    expect(Object.keys(files).length).toBeGreaterThan(200)
    const all = Object.entries(files).map(([file, code]) => [file, found(code)])
    expect(Object.fromEntries(all.filter(([, uses]) => uses.length))).toEqual(KEPT)
})

it.each([
    "import { Sparkles } from 'lucide-react'",
    '<SparkleIcon />',
    '<p>✨ New</p>',
    '<span className="bg-fi-accent bg-clip-text">Follow</span>',
    '<span className="text-transparent">Follow</span>',
    '<button className="rounded-xl bg-linear-to-r from-fi-accent to-fi-opp">',
    '<button className="hover:bg-gradient-to-r">',
    '<button className="bg-linear-45">',
    '<button className="bg-radial-[at_25%_25%]">',
    "<button style={{ background: 'linear-gradient(red, blue)' }}>",
    '<linearGradient id="g" />',
    '<div className="bg-fi-accent/15 blur-3xl" />',
])('finds %j', (code) => {
    expect(found(code)).toHaveLength(1)
})

it.each(['<button className="bg-fi-accent text-fi-on-accent hover:bg-fi-accent-hover">', '<div className="bg-black/70 backdrop-blur-sm" />', '<p className="shadow-lg">'])('not %j', (code) => {
    expect(found(code)).toEqual([])
})
