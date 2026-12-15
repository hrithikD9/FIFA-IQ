// Timestamps on admin screens: shown in the viewer's local time, exact UTC on hover.

const parse = (iso) => {
    if (!iso) return null
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? null : d
}

/** "Dec 14, 2026, 9:30 AM" in the viewer's locale and time zone; null when missing. */
export const localDateTime = (iso) => parse(iso)?.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) ?? null

/** "Dec 14, 2026" in the viewer's time zone; null when missing. */
export const localDate = (iso) => parse(iso)?.toLocaleDateString(undefined, { dateStyle: 'medium' }) ?? null

/** "2026-12-14 03:30:00 UTC"; null when missing. */
export const utcExact = (iso) => {
    const d = parse(iso)
    return d ? `${d.toISOString().slice(0, 19).replace('T', ' ')} UTC` : null
}

/** A calendar date ("2026-12-02") as "Dec 2, 2026", never shifted by the time zone. */
export const calendarDate = (ymd) =>
    ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' }) : null
