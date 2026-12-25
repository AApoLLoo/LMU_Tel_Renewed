/** The desktop app sets this when it runs the server itself, alone or for a team race: no team to manage nor to change. */
export const isSolo = () => localStorage.getItem('nmfs.solo') !== null
/** Alone on this PC: for practice. */
export const isAlone = () => localStorage.getItem('nmfs.solo') === '1'
