import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// Why something is missing or late (what we pay for data) is nothing for the people who use the site. The server's texts: backend/tests/test_public_messages.py.
const FREE_TIER = /\bfree[\s-]+(?:ai\s+)?(?:data|tier|quota|plan)|\bdata plan|\bpaid football-data/i

const withoutComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
const found = (code) => FREE_TIER.test(withoutComments(code))

const files = import.meta.glob(['./**/*.{js,jsx}', '!./**/*.test.{js,jsx}', '!./components/admin/**', '!./pages/AdminDashboard.jsx'], { query: '?raw', import: 'default', eager: true })
files['../index.html'] = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

it('no text on the site speaks of a free tier', () => {
    expect(Object.keys(files).length).toBeGreaterThan(200)
    expect(Object.keys(files).filter((file) => found(files[file]))).toEqual([])
})

it.each(['<p>Scores on the free\n    data tier are late.</p>', "'Today’s free-tier request limit'", "{ title: 'Free AI quota used up' }", "link('https://x.org', 'its free quota')"])('finds %j', (code) => {
    expect(found(code)).toBe(true)
})

it.each(['// not on the free data tier', '{/* not on the free data tier */}', '<p>A free student project</p>'])('not %j', (code) => {
    expect(found(code)).toBe(false)
})
