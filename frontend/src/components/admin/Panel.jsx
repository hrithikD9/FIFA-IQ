import React from 'react'
import { Card, ErrorState, SectionHeader, Skeleton } from '../football/ui'

/** Admin dashboard card: the same padding, header and full row height everywhere. */
export const Panel = ({ title, subtitle, icon: Icon, right, className = '', children }) => (
    <Card role="region" aria-label={title} className={`flex h-full min-w-0 flex-col gap-4 p-6 ${className}`}>
        <SectionHeader
            title={title}
            subtitle={subtitle}
            right={right}
            badge={
                Icon && (
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-fi-accent/10 text-fi-accent">
                        <Icon className="size-5" aria-hidden="true" />
                    </span>
                )
            }
        />
        {children}
    </Card>
)

/**
 * Loading, error-with-retry or the loaded content of one `useApi` query.
 * `children` is called with the data.
 */
export const PanelState = ({ query, label, skeleton = 'h-40', children }) => {
    if (query.error) return <ErrorState title={`Couldn't load ${label}`} error={query.error} onRetry={query.reload} />
    if (query.data == null) {
        return (
            <div role="status">
                <span className="sr-only">Loading {label}…</span>
                <Skeleton className={skeleton} />
            </div>
        )
    }
    return children(query.data)
}
