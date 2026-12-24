import React from 'react'
import { EyeOff } from 'lucide-react'
import { Pill } from '../football/ui'

/** Marks a comment that its reports have hidden from everyone but its author. For admins only. */
const HiddenPill = ({ reports }) => (
    <Pill tone="loss">
        <EyeOff className="size-3.5" aria-hidden="true" /> Hidden ({reports} report{reports === 1 ? '' : 's'})
    </Pill>
)

export default HiddenPill
