import { timeAgo } from '../lib/format.js';

function Meter({ label, window }) {
  if (!window) return null;
  const reset = window.reset_since || window.percent === null;
  return (
    <div className="grid gap-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className="tabular-nums">{reset ? 'reset since the last reading' : `${window.percent}%`}</span>
      </div>
      <div className="h-2 rounded-full bg-muted" role="img" aria-label={reset ? `${label}: reset since the last reading` : `${label}: ${window.percent}% used`}>
        {reset ? null : <div className={`h-2 rounded-full ${window.percent >= 90 ? 'bg-danger' : window.percent >= 70 ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${Math.min(window.percent, 100)}%` }} />}
      </div>
      {window.resets_at && !reset ? <span className="text-xs text-muted-foreground">Resets {new Date(window.resets_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span> : null}
    </div>
  );
}

/** Where the account's usage limits stand: Claude's five-hour and weekly windows from the last reading, or why there is none. */
export default function UsageLimits({ limits }) {
  if (!limits) return null;
  const claude = limits.claude;
  return (
    <section className="grid gap-3 sm:grid-cols-2" data-testid="usage-limits">
      <div className="grid gap-3 rounded-lg border border-border bg-card p-4">
        <h2 className="text-sm font-medium">Claude limits</h2>
        {claude?.available ? (
          <>
            <Meter label="5-hour window" window={claude.five_hour} />
            <Meter label="Weekly window" window={claude.seven_day} />
            <p className="text-xs text-muted-foreground">Read {timeAgo(new Date(Date.parse(claude.as_of)).toISOString())} from {claude.source || 'the logs on your Mac'}. It updates when Claude runs in T3 Code.</p>
          </>
        ) : <p className="text-sm text-muted-foreground">{claude?.reason || 'Limit not available'}</p>}
      </div>
      <div className="grid gap-2 rounded-lg border border-border bg-card p-4">
        <h2 className="text-sm font-medium">Codex limits</h2>
        <p className="text-sm text-muted-foreground">{limits.codex?.reason || 'Limit not available'}</p>
      </div>
    </section>
  );
}
