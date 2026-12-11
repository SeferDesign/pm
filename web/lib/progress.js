'use client';

import { createElement } from 'react';
import { LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';

/**
 * A toast about something still going on (waiting, starting, connecting), as opposed to done or created: a spinner in the
 * "in progress" blue (`toast.loading` looks the same, and stays until it is replaced; this one goes away by itself).
 */
export function progressToast(message, options = {}) {
  return toast.info(message, { icon: createElement(LoaderCircle, { className: 'size-4 animate-spin', 'aria-hidden': true }), className: 'toast-progress', ...options });
}
