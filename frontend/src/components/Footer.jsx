import React from 'react'
import { Link } from 'react-router-dom'

const SOURCES = [
    { href: 'https://www.football-data.org', label: 'football-data.org', note: 'fixtures, results, squads' },
    { href: 'https://www.thesportsdb.com', label: 'TheSportsDB', note: 'player photos and bios' },
    { href: 'https://highlightly.net', label: 'Highlightly', note: 'goal scorers, cards, line-ups' },
    { href: 'https://www.api-football.com', label: 'API-Football', note: 'goal scorers and red cards in notifications' },
    { href: 'https://www.espn.com/soccer', label: 'ESPN', note: 'football headlines' },
    { href: 'https://github.com/martj42/international_results', label: 'International results dataset', note: 'model training data' },
    { href: 'https://commons.wikimedia.org', label: 'Wikipedia / Wikimedia Commons', note: 'history pictures, more player photos, flags' },
    { href: 'https://flagcdn.com', label: 'Flagpedia (flagcdn)', note: 'national flags' },
]

const Footer = () => (
    <footer className="border-t border-fi-border bg-fi-bg pb-[env(safe-area-inset-bottom)] font-body">
        <div className="mx-auto flex max-w-[1400px] flex-col gap-8 px-4 py-10 sm:px-6 md:flex-row lg:px-10 md:justify-between">
            <div className="flex flex-col gap-2">
                <Link to="/" className="font-display text-2xl font-bold text-fi-accent-light">
                    FIFA-IQ
                </Link>
                <p className="max-w-xs text-sm text-fi-muted">
                    Football data and match prediction. Scores can be a few minutes late.
                </p>
            </div>
            <div className="flex flex-col gap-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-fi-muted">Data sources</p>
                <ul className="flex flex-col gap-2 text-sm">
                    {SOURCES.map((s) => (
                        <li key={s.href}>
                            <a href={s.href} target="_blank" rel="noreferrer noopener" className="font-medium text-fi-link hover:text-fi-accent-light">
                                {s.label}
                            </a>
                            <span className="text-fi-muted"> · {s.note}</span>
                        </li>
                    ))}
                </ul>
            </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 border-t border-fi-border px-4 py-4 text-xs text-fi-muted">
            <p>© {new Date().getFullYear()} FIFA-IQ</p>
            <Link to="/privacy" className="font-medium text-fi-link hover:text-fi-accent-light">
                Privacy policy
            </Link>
            <Link to="/terms" className="font-medium text-fi-link hover:text-fi-accent-light">
                Terms
            </Link>
        </div>
    </footer>
)

export default Footer
