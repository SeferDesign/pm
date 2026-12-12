'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarArrowDown, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Alert, AlertDescription } from './ui/alert.js';
import { Button } from './ui/button.js';

/**
 * Days and weeks that hold more planned work than the working day does ("Thursday has 9h planned in a 6h day, and 3 tasks are due
 * that week."), each with one button that pushes the lowest-ranked work to the next day with room.
 */
export default function CapacityWarning({ warnings }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  if (!warnings?.length) return null;

  async function relieve(warning) {
    setBusy(warning.day);
    try {
      const result = await apiFetch('/capacity/relieve', { method: 'POST', body: warning.kind === 'week' ? { week: warning.day } : { day: warning.day } });
      toast.success(result.message);
      router.refresh();
    } catch (error) {
      toast.error('Could not move the work', { description: error.message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-2" data-testid="capacity-warnings">
      {warnings.map((warning) => (
        <Alert key={`${warning.kind}-${warning.day}`} variant="warning" role="status">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="font-medium">{warning.message}</span>
              {warning.moves?.length ? (
                <Button type="button" variant="outline" size="sm" className="ml-auto text-foreground" disabled={busy !== null} onClick={() => relieve(warning)}>
                  <CalendarArrowDown aria-hidden="true" />{warning.suggestion.replace(/\.$/, '')}
                </Button>
              ) : <span className="opacity-80">{warning.suggestion}</span>}
            </div>
          </AlertDescription>
        </Alert>
      ))}
    </div>
  );
}
