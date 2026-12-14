// Light, dark or the system's (the default). Kept in this browser (a cookie, so the server draws the right one from the first paint).

export const themeCookie = 'pm_theme';

/** Whether Today's combined view fills in free time: on unless the cookie says 0. */
export const freeTimeCookie = 'pm_free_time';
export const freeTimeOn = (value) => value !== '0';

export const themeOptions = [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']];

/** The theme a cookie value names: `light` or `dark`; anything else (or nothing) is the system's. */
export const themeOf = (value) => (value === 'light' || value === 'dark' ? value : 'system');
