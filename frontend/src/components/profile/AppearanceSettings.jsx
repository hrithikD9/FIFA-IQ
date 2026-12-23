import React from 'react'
import { Palette } from 'lucide-react'
import { Card, Segmented } from '../football/ui'
import { useTheme } from '../../context/useTheme'
import SectionTitle from './SectionTitle'

const OPTIONS = [
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
    { value: 'system', label: 'System' },
]

/** Light, dark, or the device's setting; saved on this device. */
const AppearanceSettings = () => {
    const { preference, theme, setPreference } = useTheme()
    return (
        <Card data-tour="profile-theme" className="flex flex-col gap-5 p-5 sm:p-6">
            <SectionTitle icon={Palette} title="Appearance" subtitle="Saved on this device." />
            <Segmented options={OPTIONS} value={preference} onChange={setPreference} label="Theme" className="self-start" />
            {preference === 'system' && <p className="text-xs text-fi-muted">Following your device: {theme} right now.</p>}
        </Card>
    )
}

export default AppearanceSettings
