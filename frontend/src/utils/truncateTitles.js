/**
 * Text cut off with Tailwind's `truncate` shows its full text as a tooltip on hover.
 * Only elements that really overflow get a title, and an existing title is kept.
 */
export function installTruncateTitles(root = document) {
    const onOver = (e) => {
        const el = e.target.closest?.('.truncate')
        if (el && !el.title && el.scrollWidth > el.clientWidth) el.title = el.textContent.trim()
    }
    root.addEventListener('mouseover', onOver)
    return () => root.removeEventListener('mouseover', onOver)
}
