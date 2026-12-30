import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { Mail } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { useApi } from '../../hooks/useApi'
import { fetchWeeklyEmail, saveWeeklyEmail } from '../../services/notificationsApi'
import { clubName, possessive } from '../../utils/weeklyEmail'
import { Segmented } from '../football/ui'

const OPTIONS = [
    { value: 'off', label: 'Off' },
    { value: 'weekly', label: 'Weekly' },
    { value: 'monthly', label: 'Monthly' },
]
const WHEN = { weekly: 'Monday morning', monthly: 'The first Monday of a month, in the morning' }

/** How often the email about the favourite club comes. Nothing while the feature isn't there (`available`). */
const WeeklyEmailSettings = () => {
    const { user } = useAuth()
    const { data } = useApi('weekly-email', (signal) => fetchWeeklyEmail(signal))
    const [chosen, setChosen] = useState(null)
    const [error, setError] = useState('')
    if (!data?.available || !user) return null
    const club = user.favoriteClub
    const frequency = chosen ?? data.frequency

    const choose = async (to) => {
        setChosen(to)
        setError('')
        try {
            setChosen((await saveWeeklyEmail(to, 'settings')).frequency)
        } catch (failure) {
            setChosen(frequency)
            setError(failure?.message || 'Couldn’t save. Please try again.')
        }
    }

    return (
        <section aria-labelledby="weekly-email" className="flex flex-col gap-3 rounded-xl border border-fi-border/70 bg-fi-inset p-4">
            <div className="flex items-start gap-3">
                <Mail className="mt-0.5 size-5 shrink-0 text-fi-accent" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                    <h3 id="weekly-email" className="text-sm font-semibold text-fi-strong">
                        {club ? possessive(clubName(club)) : 'Your club’s'} week by email
                    </h3>
                    {club ? (
                        <p className="text-xs leading-relaxed wrap-anywhere text-fi-muted">
                            {WHEN[frequency] ?? WHEN.weekly}, to {user.email}
                        </p>
                    ) : (
                        <p className="text-xs leading-relaxed text-fi-muted">
                            <Link to="/profile" className="font-semibold text-fi-link hover:text-fi-accent-light">
                                Pick a favourite club
                            </Link>{' '}
                            first.
                        </p>
                    )}
                </div>
            </div>
            {(club || frequency !== 'off') && <Segmented label="How often" options={OPTIONS} value={frequency} onChange={choose} className="flex! w-full flex-nowrap! [&>button]:min-h-11 [&>button]:flex-1" />}
            {club && <p className="text-xs leading-relaxed text-fi-muted">Nothing comes in a week without news about your club.</p>}
            {error && (
                <p role="alert" className="text-sm text-fi-loss">
                    {error}
                </p>
            )}
        </section>
    )
}

export default WeeklyEmailSettings
