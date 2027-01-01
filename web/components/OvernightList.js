'use client';

import { useRouter } from 'next/navigation';
import { DecisionCard } from './DecisionMode.js';

/** Needs Me's Overnight section where there is no card beside the list: each run's card, one under the other. */
export default function OvernightList({ section }) {
  const router = useRouter();
  return (
    <div className="grid gap-3">
      {section.items.map((item) => (
        <div key={item.key} className="min-w-0 rounded-lg border border-border p-4">
          <DecisionCard item={{ ...item, section: section.key, reason: section.title }} onDecided={() => router.refresh()} />
        </div>
      ))}
    </div>
  );
}
