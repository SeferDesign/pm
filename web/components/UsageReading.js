import { TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription } from '@seferdesign/ui';

/** How the last read of the logs on the Mac went, with a warning for anything that makes the numbers on this page too low or too old. */
export default function UsageReading({ reading }) {
  if (!reading?.available) return null;
  return (
    <section className="grid gap-2" data-testid="usage-reading">
      {reading.warnings.map((warning) => (
        <Alert key={warning} variant="warning" role="status">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription>{warning}</AlertDescription>
        </Alert>
      ))}
      <p className="text-xs text-muted-foreground">Read {reading.age_minutes < 1 ? 'just now' : `${reading.age_minutes} min ago`}: {reading.files} log files, {reading.messages.toLocaleString('en-US')} messages.</p>
    </section>
  );
}
