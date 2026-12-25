'use client';

import { useEffect } from 'react';
import { sawTask } from '../lib/recent.js';

/** Remembers a task's page was opened (the palette's Recent group). */
export default function SawTask({ task }) {
  useEffect(() => { sawTask(task); }, [task]);
  return null;
}
