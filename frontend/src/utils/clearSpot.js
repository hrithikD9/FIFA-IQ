import { FIELDS } from './tour'

const STEPS = 4 // points looked at in each direction
const MARGIN = 4 // px around the spot
const CONTROLS = 'a[href], button, summary, label, [role="button"], [role="switch"], [role="tab"], [role="slider"], [tabindex="0"]'
const PICTURES = 'img, svg, canvas, video'
const ON_TOP = 'dialog, [data-toast]' // the page under a modal box can't be looked at

const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

/** Whether some of the element's own text is in the spot. */
const hasTextIn = (el, spot) =>
    [...el.childNodes].some((node) => {
        if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) return false
        const range = document.createRange()
        range.selectNodeContents(node)
        return [...range.getClientRects()].some((r) => overlaps(r, spot))
    })

const covers = (el, spot) => {
    const { width, height } = el.getBoundingClientRect()
    if (el.matches(`${FIELDS}, ${ON_TOP}`)) return true
    // The free corner of a big card that is a link may be covered: the rest of it still works. So may a big picture's.
    const small = width * height < 4 * (spot.right - spot.left) * (spot.bottom - spot.top)
    return (small && el.matches(`${CONTROLS}, ${PICTURES}`)) || hasTextIn(el, spot)
}

/** Whether a floating element would cover nothing people read or press where it is now: no text, link, button, field or small picture. */
export const isClearSpot = (floating) => {
    const r = floating.getBoundingClientRect()
    const spot = { left: r.left - MARGIN, right: r.right + MARGIN, top: r.top - MARGIN, bottom: r.bottom + MARGIN }
    const under = new Set()
    for (let i = 0; i <= STEPS; i++) {
        for (let j = 0; j <= STEPS; j++) {
            const x = spot.left + ((spot.right - spot.left) * i) / STEPS
            const y = spot.top + ((spot.bottom - spot.top) * j) / STEPS
            document.elementsFromPoint(x, y).forEach((el) => under.add(el))
        }
    }
    return [...under].every((el) => floating.contains(el) || !covers(el, spot))
}
