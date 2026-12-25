/** The desktop app sets this when it runs the server itself, alone or for a team race: no team to manage nor to change. */
export const isSolo = () => localStorage.getItem('fbt.solo') !== null
/** The dashboard is a friend's, opened by the app: nothing can be changed there. */
export const isFriend = () => localStorage.getItem('fbt.solo') === 'ami'
