/** The desktop app sets this when the driver is alone: no team to manage nor to change. */
export const isSolo = () => localStorage.getItem('fbt.solo') !== null
/** The dashboard is a friend's, opened by the app: nothing can be changed there. */
export const isFriend = () => localStorage.getItem('fbt.solo') === 'ami'
