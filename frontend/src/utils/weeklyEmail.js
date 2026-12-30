/** "Barça’s", "Juventus’". */
export const possessive = (name) => `${name}${name.endsWith('s') ? '’' : '’s'}`

export const clubName = (club) => club.short_name || club.name

/** The browser's, such as "Asia/Dhaka". */
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
