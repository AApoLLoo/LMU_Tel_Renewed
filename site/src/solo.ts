/** The desktop app sets this when the driver is alone: no team to manage nor to change. */
export const isSolo = () => localStorage.getItem('fbt.solo') === '1'
