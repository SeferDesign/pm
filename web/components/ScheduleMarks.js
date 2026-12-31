'use client';

import { Bot, Repeat2 } from 'lucide-react';
import { agentMarkText, repeatMarkText } from '../lib/repeat.js';

/** What a task does by itself, in a row or a card: how it repeats, and the agent still to start on its due day. */
export default function ScheduleMarks({ task }) {
  const repeat = repeatMarkText(task);
  const agent = agentMarkText(task);
  return (
    <>
      {repeat ? <span title={`Repeats${task.recurring_label ? `: ${task.recurring_label}` : ' on a schedule'}`} className="inline-flex items-center gap-1"><Repeat2 className="size-3" aria-hidden="true" />{repeat}</span> : null}
      {agent ? <span title="An AI agent starts by itself on the due day" className="inline-flex items-center gap-1 text-primary"><Bot className="size-3" aria-hidden="true" />{agent}</span> : null}
    </>
  );
}
