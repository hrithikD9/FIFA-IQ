import { createContext, useContext } from 'react'

export const ThemeContextObject = createContext(null)

// Outside the provider (isolated tests) the theme is fixed: dark, as the page loads by default.
const FIXED = { preference: 'system', theme: 'dark', setPreference: () => {} }

export const useTheme = () => useContext(ThemeContextObject) ?? FIXED
