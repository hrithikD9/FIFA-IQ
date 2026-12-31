// Headlines for tests. All of them are made up: nothing here was ever published.
const HOUR = 3_600_000
let last = 0

/** One headline, `hours` old. */
export const story = (title, more = {}, hours = 2) => ({
    id: (++last).toString(16).padStart(16, '0'),
    title,
    source: 'ESPN',
    url: `https://www.espn.com/football/story/_/id/${last}/made-up`,
    at: new Date(Date.now() - hours * HOUR).toISOString(),
    topic: null,
    clubs: [],
    ...more,
})
