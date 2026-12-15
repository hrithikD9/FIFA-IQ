import React from 'react'
import { Moon, Sun } from 'lucide-react'
import { useTheme } from '../../context/useTheme'

/** Top-bar sun/moon button: switches between light and dark (the profile page also offers "System"). */
const ThemeToggle = ({ className = 'size-11' }) => {
    const { theme, setPreference } = useTheme()
    const next = theme === 'dark' ? 'light' : 'dark'
    const label = `Switch to ${next} theme`
    return (
        <button
            type="button"
            onClick={() => setPreference(next)}
            aria-label={label}
            title={label}
            className={`grid place-items-center rounded-full border border-fi-border bg-fi-surface text-fi-text transition-colors hover:border-fi-accent/50 hover:text-fi-strong ${className}`}
        >
            {theme === 'dark' ? <Sun className="size-5" aria-hidden="true" /> : <Moon className="size-5" aria-hidden="true" />}
        </button>
    )
}

export default ThemeToggle
