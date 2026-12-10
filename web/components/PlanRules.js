'use client';

import Link from 'next/link';
import { useLocalized } from './LocaleProvider.js';

/** The rules a plan follows, as the API worked them out from the planning settings. Closed by default; open it to read them. */
export default function PlanRules({ rules, settingsLink = true, defaultOpen = false }) {
  const said = useLocalized();
  if (!rules?.length) return null;
  return (
    <details open={defaultOpen || undefined} className="rounded-md border border-border bg-card px-3 py-2 text-sm">
      <summary className="cursor-pointer select-none font-medium">Rules this plan follows <span className="font-normal text-muted-foreground">({rules.length})</span></summary>
      <ul className="mt-2 grid list-disc gap-1.5 pl-5 text-muted-foreground">
        {rules.map((rule) => <li key={rule.id}>{said(rule.text)}</li>)}
      </ul>
      {settingsLink ? <p className="mt-2 text-xs text-muted-foreground">Change them in <Link href="/plan/settings" className="underline">Planning settings</Link>.</p> : null}
    </details>
  );
}
