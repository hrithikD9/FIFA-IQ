import React from 'react'
import { Link } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { Card } from '../components/football/ui'
import { usePageTitle } from '../hooks/usePageTitle'

/** Any address the app doesn't know. */
const NotFound = () => {
    usePageTitle('Page not found')
    return (
        <Card className="mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-12 text-center">
            <Compass className="size-8 text-fi-accent" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold text-fi-strong">Page not found</h1>
            <p className="text-sm text-fi-muted">This link doesn&apos;t lead anywhere. It may be mistyped, or the page may have moved.</p>
            <Link
                to="/"
                className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-fi-accent px-5 text-sm font-semibold text-fi-on-accent hover:bg-fi-accent-hover"
            >
                Go to the homepage
            </Link>
        </Card>
    )
}

export default NotFound
