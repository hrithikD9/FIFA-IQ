import { FIELDS } from './tour'

const STEPS = 4 // points looked at in each direction
const MARGIN = 4 // px around the spot
const CONTROLS = 'a[href], button, summary, label, [role="button"], [role="switch"], [role="tab"], [role="slider"], [tabindex="0"]'
const ON_TOP = 'dialog, [role="dialog"], [role="menu"], [role="listbox"], [data-toast]' // the page under a modal box can't be looked at

const isInTheWay = (el, spot) => {
    if (el.matches(`${FIELDS}, ${ON_TOP}`)) return true
    // A whole card that is a link may be covered in part: the rest of it still works.
    return el.matches(CONTROLS) && el.getBoundingClientRect().height < 1.5 * (spot.bottom - spot.top)
}

/** Whether a floating element, moved `up` px, would cover nothing people tap or type in, and no toast or open box. Text and pictures don't count. */
export const isClearSpot = (floating, up = 0) => {
    const r = floating.getBoundingClientRect()
    const spot = { left: r.left - MARGIN, right: r.right + MARGIN, top: r.top - up - MARGIN, bottom: r.bottom - up + MARGIN }
    for (let i = 0; i <= STEPS; i++) {
        for (let j = 0; j <= STEPS; j++) {
            const x = spot.left + ((spot.right - spot.left) * i) / STEPS
            const y = spot.top + ((spot.bottom - spot.top) * j) / STEPS
            if (document.elementsFromPoint(x, y).some((el) => !floating.contains(el) && isInTheWay(el, spot))) return false
        }
    }
    return true
}
