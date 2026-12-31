import { timeAgo } from '../../utils/football'

/** "ESPN · 2 h ago", or only "ESPN" if the server doesn't know how old the headline is. */
export const byline = ({ source, at }, now) => (at ? `${source} · ${timeAgo(at, now)}` : source)
