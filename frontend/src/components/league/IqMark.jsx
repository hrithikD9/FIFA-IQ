import React from 'react'

const SIZES = { xs: 'size-4 rounded-[5px] text-[8px]', sm: 'size-6 rounded-md text-[10px]', md: 'size-8 rounded-lg text-xs', lg: 'size-12 rounded-xl text-base' }

/** The FIFA-IQ model's mark, where a person has a photo. Whatever it stands for is also said in words next to it. */
const IqMark = ({ size = 'md' }) => (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center bg-fi-opp font-display font-bold text-fi-bg ${SIZES[size]}`}>
        IQ
    </span>
)

export default IqMark
