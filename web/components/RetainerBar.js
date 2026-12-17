export const paceBadges = { ahead: ['warning', 'Ahead of pace'], on_track: ['success', 'On track'], behind: ['info', 'Behind pace'] };

/** The share of a retainer used, drawn as a bar with a labelled "Pace" line across it at how far through the period it is: a bar short of the line is behind it. */
export default function RetainerBar({ data, period, compact = false }) {
  const used = Math.min(data.percent, 100);
  const elapsed = Math.min(Math.max(data.elapsed_percent, 0), 100);
  if (compact) {
    // The list's version: a slimmer bar and just the pace line, no label (the badge beside it says behind, on or ahead).
    return (
      <div className="relative py-1" role="img" aria-label={`${data.percent}% of the retainer used, ${data.elapsed_percent}% of the ${period} gone`}>
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div className={`h-full ${data.over ? 'bg-danger' : 'bg-primary'}`} style={{ width: `${used}%` }} />
        </div>
        <div className="absolute inset-y-0 w-0" style={{ left: `${elapsed}%` }} data-testid="retainer-pace">
          <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded bg-foreground ring-1 ring-card" />
        </div>
      </div>
    );
  }
  return (
    <div className="relative pt-5" role="img" aria-label={`${data.percent}% of the retainer used, ${data.elapsed_percent}% of the ${period} gone`}>
      <div className="h-5 overflow-hidden rounded-full bg-muted">
        <div className={`h-full ${data.over ? 'bg-danger' : 'bg-primary'}`} style={{ width: `${used}%` }} />
      </div>
      <div className="absolute inset-y-0 w-0" style={{ left: `${elapsed}%` }} data-testid="retainer-pace">
        <span className={`absolute top-0 whitespace-nowrap text-xs font-medium leading-none text-foreground ${elapsed < 8 ? 'left-0' : elapsed > 92 ? 'right-0' : '-translate-x-1/2'}`}>Pace</span>
        <div className="absolute bottom-[-4px] top-[14px] w-0.5 -translate-x-1/2 rounded bg-foreground ring-2 ring-card" />
      </div>
    </div>
  );
}
