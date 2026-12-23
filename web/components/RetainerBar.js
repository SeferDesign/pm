import { ProgressBar } from '@seferdesign/ui';

export const paceBadges = { ahead: ['warning', 'Ahead of pace'], on_track: ['success', 'On track'], behind: ['info', 'Behind pace'] };

/** The share of a retainer used, drawn as a bar with a labelled "Pace" line across it at how far through the period it is: a bar short of the line is behind it. */
export default function RetainerBar({ data, period, compact = false }) {
  // The list's version is slimmer and has just the pace line, no label (the badge beside it says behind, on or ahead).
  return (
    <ProgressBar value={data.percent / 100} tone={data.over ? 'danger' : 'primary'} size={compact ? 'lg' : 'xl'} label="Retainer used"
      valueText={`${data.percent}% of the retainer used, ${data.elapsed_percent}% of the ${period} gone`}
      marker={data.elapsed_percent / 100} markerLabel={compact ? undefined : 'Pace'} />
  );
}
