import React from 'react'

/** Icon, title and optional subtitle at the top of a profile section. */
const SectionTitle = ({ icon, title, subtitle, tone = 'accent' }) => {
    const Icon = icon
    const tones = { accent: 'bg-fi-accent/10 text-fi-accent', danger: 'bg-fi-loss/10 text-fi-loss' }
    return (
        <div className="flex items-center gap-3">
            <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${tones[tone]}`}>
                <Icon className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
                <h2 className="font-display text-xl font-semibold text-fi-strong">{title}</h2>
                {subtitle && <p className="text-[13px] text-fi-muted">{subtitle}</p>}
            </div>
        </div>
    )
}

export default SectionTitle
