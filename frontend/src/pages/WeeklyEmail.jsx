import React, { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Button, Card, Skeleton } from '../components/football/ui'
import { usePageTitle } from '../hooks/usePageTitle'
import { changeWeeklyEmail } from '../services/publicApi'

const SETTINGS = '/profile?tab=notifications'
const SAID = {
    off: ['You won’t get this email any more', 'Your account and your other notifications stay as they are.'],
    monthly: ['You get it once a month now', 'It comes on the first Monday of a month and is about the month before.'],
    weekly: ['It’s back on', 'You get your club’s week on Monday mornings again.'],
}

/**
 * Where the links in the weekly email lead: #off=<token> or #monthly=<token>. Works without signing in. The token is taken out of the address at
 * once and kept with this entry of the browser's history, so that a reload still knows it.
 */
const WeeklyEmail = () => {
    usePageTitle('Weekly email')
    const { hash, state } = useLocation()
    const navigate = useNavigate()
    const [, what, token] = /^#(off|monthly)=(\w+)$/.exec(hash) ?? [null, state?.what, state?.token]
    const [answer, setAnswer] = useState(null) // { token, what, said: [title, text], off, error }
    const [saving, setSaving] = useState(false)

    useEffect(() => {
        if (hash) navigate('/weekly-email', { replace: true, state: { what, token } })
    }, [hash, navigate, what, token])

    const change = (to) =>
        changeWeeklyEmail(token, to).then(
            ({ frequency }) => setAnswer({ said: to === 'back' && frequency === 'monthly' ? ['It’s back on', SAID.monthly[1]] : SAID[frequency], off: frequency === 'off' }),
            (error) => setAnswer({ error, to, wrong: error?.status === 404 }),
        )

    useEffect(() => {
        if (token && !hash) change(what)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each link
    }, [token, what, hash])

    const again = async (to) => {
        setSaving(true)
        await change(to)
        setSaving(false)
    }

    const settings = (
        <Link to={SETTINGS} className="font-semibold text-fi-link hover:text-fi-accent-light">
            notification settings
        </Link>
    )
    const wrong = !token || answer?.wrong
    const [title, text] = wrong
        ? ['This link doesn’t work any more', <>Sign in and choose how often you get the email in your {settings}.</>]
        : answer?.error
          ? ['That didn’t work', <>{answer.error.status === 429 ? answer.error.message : 'We couldn’t save it.'} You can also change it in your {settings}.</>]
          : (answer?.said ?? [])

    return (
        <Card className="mx-auto mt-6 flex max-w-xl flex-col items-start gap-4 p-6 sm:mt-10 sm:p-8" aria-live="polite">
            {!title ? (
                <div role="status" className="w-full">
                    <span className="sr-only">Saving your choice…</span>
                    <Skeleton className="h-28" />
                </div>
            ) : (
                <>
                    <h1 className="font-display text-2xl leading-tight font-bold text-fi-strong">{title}</h1>
                    <p className="text-base leading-relaxed">{text}</p>
                    {!wrong && answer.error && (
                        <Button onClick={() => again(answer.to)} disabled={saving} className="min-h-12!">
                            Try again
                        </Button>
                    )}
                    {answer?.off && (
                        <Button onClick={() => again('back')} disabled={saving} className="min-h-12! whitespace-normal!">
                            That was a mistake, turn it back on
                        </Button>
                    )}
                </>
            )}
        </Card>
    )
}

export default WeeklyEmail
