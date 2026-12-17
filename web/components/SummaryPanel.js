'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/client-api.js';
import CopyButton from './CopyButton.js';

/** A client's week as an update you can paste: done, in progress, waiting, coming up, and the retainer's hours. */
export default function SummaryPanel({ client }) {
  const [days, setDays] = useState(7);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    apiFetch(`/clients/${client}/summary?days=${days}`).then((data) => live && (setSummary(data), setError(null))).catch((failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [client, days]);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">Look back</span>
          <select className="form-select w-32" value={days} onChange={(event) => setDays(Number(event.target.value))}>
            {[[7, '7 days'], [14, '14 days'], [30, '30 days']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {summary ? <CopyButton text={summary.markdown} label="Copy as markdown" /> : null}
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {summary ? <pre className="prose-pre">{summary.markdown}</pre> : <p className="text-sm text-muted-foreground">Loading…</p>}
      <p className="text-xs text-muted-foreground">Done counts tasks you finished through pm or that were completed since pm started watching; tasks that just left your list are not counted. The hours line is there when the client has a retainer and Biz could be read.</p>
    </div>
  );
}
