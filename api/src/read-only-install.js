// Imported first by server.js, so the guard is on `fetch` before anything else is loaded. See read-only.js.
import { installReadOnly } from './read-only.js';

installReadOnly();
