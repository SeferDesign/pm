'use client';

import { useRouter } from 'next/navigation';
import { CircleCheck, CircleX, Circle, Layers } from 'lucide-react';
import { RichSelect } from '@seferdesign/ui';

const options = [
  { value: 'open', label: 'Open', icon: <Circle /> },
  { value: 'done', label: 'Closed', icon: <CircleCheck className="text-success" /> },
  { value: 'completed', label: 'Completed', icon: <CircleCheck className="text-success" /> },
  { value: 'not_planned', label: 'Not planned', icon: <CircleX className="text-muted-foreground" /> },
  { value: 'all', label: 'All', icon: <Layers /> }
];

/** A project's Open / Closed choice, on the Select row: only its icon while it is Open. */
export default function StateFilter({ path, state }) {
  const router = useRouter();
  return <RichSelect aria-label="Task state" compactValue="open" value={state} onValueChange={(next) => router.push(next === 'open' ? path : `${path}?state=${next}`)} options={options} />;
}
