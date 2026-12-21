import { timeAgo } from '../lib/format.js';
import { Badge } from '@seferdesign/ui';

const paceBadges = { ahead: ['warning', 'Ahead of pace'], on_track: ['success', 'On track'], behind: ['info', 'Behind pace'] };

// Like a client's retainer: the bar is the share used and the "Pace" line is how far through the window it is, so the bar should reach it.
function Meter({ label, window }) {
  if (!window) return null;
  const reset = window.reset_since || window.percent === null;
  const [variant, paceLabel] = paceBadges[window.pace] || [];
  const elapsed = Math.min(Math.max(window.elapsed_percent ?? 0, 0), 100);
  const tone = window.percent >= 90 ? 'bg-danger' : window.percent >= 70 ? 'bg-warning' : 'bg-primary';
  return (
    <div className="grid gap-1" data-testid="usage-limit-window">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-sm">
        <span>{label}</span>
        <span className="flex items-baseline gap-2">
          <span className="tabular-nums">{reset ? 'reset since the last reading' : `${window.percent}%`}</span>
          {!reset && paceLabel ? <Badge variant={window.over ? 'danger' : variant}>{window.over ? 'At the limit' : paceLabel}</Badge> : null}
        </span>
      </div>
      <div className={`relative ${window.pace && !reset ? 'pt-5' : ''}`} role="img" aria-label={reset ? `${label}: reset since the last reading` : `${label}: ${window.percent}% used${window.pace ? `, ${window.elapsed_percent}% of the window gone` : ''}`}>
        <div className="h-2 rounded-full bg-muted">
          {reset ? null : <div className={`h-2 rounded-full ${tone}`} style={{ width: `${Math.min(window.percent, 100)}%` }} />}
        </div>
        {window.pace && !reset ? (
          <div className="absolute inset-y-0 w-0" style={{ left: `${elapsed}%` }} data-testid="usage-limit-pace">
            <span className={`absolute top-0 whitespace-nowrap text-xs font-medium leading-none text-foreground ${elapsed < 8 ? 'left-0' : elapsed > 92 ? 'right-0' : '-translate-x-1/2'}`}>Pace</span>
            <div className="absolute bottom-[-4px] top-[14px] w-0.5 -translate-x-1/2 rounded bg-foreground ring-2 ring-card" />
          </div>
        ) : null}
      </div>
      {window.pace && !reset ? (
        <span className="text-xs text-muted-foreground">
          {window.elapsed_percent}% of the window is gone{window.projected_percent === null ? '.' : window.projected_percent > 100 ? `; at this pace it reaches ${window.projected_percent}%, so it would run out before it resets.` : `; at this pace it ends at ${window.projected_percent}%.`}
        </span>
      ) : null}
      {window.resets_at && !reset ? <span className="text-xs text-muted-foreground">Resets {new Date(window.resets_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span> : null}
    </div>
  );
}

/** Where the account's usage limits stand: Claude's five-hour and weekly windows from the last reading, or why there is none. */
export default function UsageLimits({ limits }) {
  if (!limits) return null;
  const claude = limits.claude;
  return (
    <section className="grid gap-3" data-testid="usage-limits">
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
    </section>
  );
}
