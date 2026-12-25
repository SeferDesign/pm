// Where you came from inside the app. AppShell counts the pages and keeps the last one.
let pages = 0;
let last = null;
let before = null;
export const sawPage = (path) => { pages += 1; before = last; last = path; };
export const cameFromApp = () => pages > 1;
/** The page before this one. A page's own effects run before AppShell records it, so `last` can still be that page. */
export const previousPath = (current) => (last === current ? before : last);
