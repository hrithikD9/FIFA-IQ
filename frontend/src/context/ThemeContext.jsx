import React, { useEffect, useMemo, useState } from 'react'
import { applyTheme, readPreference, resolveTheme, savePreference, systemQuery } from '../utils/theme'
import { ThemeContextObject } from './useTheme'

/** The saved theme choice; "system" follows the device as it changes. */
export const ThemeProvider = ({ children }) => {
    const [preference, setPreference] = useState(readPreference)
    const [systemLight, setSystemLight] = useState(() => Boolean(systemQuery()?.matches))

    useEffect(() => {
        const query = systemQuery()
        if (!query?.addEventListener) return undefined
        const onChange = (e) => setSystemLight(e.matches)
        query.addEventListener('change', onChange)
        return () => query.removeEventListener('change', onChange)
    }, [])

    const theme = preference === 'system' ? (systemLight ? 'light' : 'dark') : resolveTheme(preference)

    useEffect(() => {
        applyTheme(theme)
    }, [theme])

    const value = useMemo(
        () => ({
            preference,
            theme,
            setPreference: (next) => {
                savePreference(next)
                setPreference(next)
            },
        }),
        [preference, theme],
    )
    return <ThemeContextObject.Provider value={value}>{children}</ThemeContextObject.Provider>
}
