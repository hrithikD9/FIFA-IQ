import React from 'react'
import { localDate, localDateTime, utcExact } from '../../utils/time'

/** A timestamp in the viewer's local time, with the exact UTC time as a tooltip. */
const LocalTime = ({ iso, dateOnly = false, fallback = '—', className = '' }) => {
    const text = dateOnly ? localDate(iso) : localDateTime(iso)
    if (!text) return <span className={className}>{fallback}</span>
    return (
        <time dateTime={new Date(iso).toISOString()} title={utcExact(iso)} className={className}>
            {text}
        </time>
    )
}

export default LocalTime
