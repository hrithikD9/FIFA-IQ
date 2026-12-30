import React, { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useNotifications } from '../../context/useNotifications'
import { fetchTeamMatches } from '../../services/footballApi'
import { fetchWeeklyEmail, saveWeeklyEmail } from '../../services/notificationsApi'
import { AGAIN_LOOKS, busy, LOOK_MS, QUIET_LOOKS, secondTurn, setSecondTurn, shownByPage } from '../../utils/askGate'
import { useToast } from '../useToast'
import WeeklyEmailBox from './WeeklyEmailBox'

const opponent = (match, id) => {
    const team = match.home_team?.id === id ? match.away_team : match.home_team
    return team?.short_name || team?.name
}

/** What the box shows of the club: its last result and its next match, as far as they can be loaded. */
const clubRows = async (id) => {
    const load = (status) => fetchTeamMatches(id, { status, limit: 10 }).then((answer) => answer.matches?.[0], () => null) // as on the Dashboard
    const [last, next] = await Promise.all([load('finished'), load('scheduled')])
    return [
        last && [opponent(last, id), `${last.score?.home}–${last.score?.away}`],
        next && [opponent(next, id), new Date(next.utc_date).toLocaleDateString('en-GB', { weekday: 'long' })],
    ].filter((row) => row && row[0] && !/null|undefined/.test(row[1]))
}

/**
 * Asks someone with a favourite club once, on the Dashboard, whether they want its week by email (WeeklyEmailBox.jsx). Not in a visit in which
 * something else was shown or asked, see utils/askGate.js. The server says whether they were ever asked, so one answer counts on every device.
 */
const AskWeeklyEmail = ({ user }) => {
    const { notice } = useNotifications()
    const toast = useToast()
    const onDashboard = useLocation().pathname === '/dashboard'
    const clubId = user.favoriteClub.id
    const [rows, setRows] = useState(null) // the box is open
    const latest = useRef(null)
    useEffect(() => {
        latest.current = notice
        if (notice) setSecondTurn(user.id, 'used') // an invitation to Community, on any page
    })

    useEffect(() => {
        if (!onDashboard) return undefined
        let quiet = 0
        let answer = null
        let asking = false
        let open = true
        const look = async () => {
            if (asking || secondTurn(user.id) !== 'free') return
            if (shownByPage(latest.current)) return setSecondTurn(user.id, 'used')
            quiet = busy() ? Math.min(quiet, 0) : quiet + 1
            if (quiet < QUIET_LOOKS) return
            if (!answer) {
                asking = true
                try {
                    const { ask } = await fetchWeeklyEmail()
                    answer = { rows: ask ? await clubRows(clubId) : null }
                } catch {
                    quiet = -AGAIN_LOOKS
                }
                asking = false
                if (open && answer) look()
                return
            }
            setSecondTurn(user.id, 'used')
            setRows(answer.rows)
            answer = null // a later visit asks the server again
        }
        const timer = setInterval(look, LOOK_MS)
        return () => {
            open = false
            clearInterval(timer)
        }
    }, [user.id, clubId, onDashboard])

    const accept = async () => {
        await saveWeeklyEmail('weekly', 'dashboard')
        setRows(null)
        toast.success('You’ll get it by email', 'It comes on Monday mornings. You can change that in the notification settings.')
    }
    const refuse = () => {
        setRows(null)
        saveWeeklyEmail('off', 'dashboard').catch(() => {}) // not saved: it asks again in another visit
    }

    return rows && <WeeklyEmailBox club={user.favoriteClub} email={user.email} rows={rows} onAccept={accept} onRefuse={refuse} />
}

export default AskWeeklyEmail
