'use client';

import { Moon } from 'lucide-react';
import { Button } from '@seferdesign/ui';
import { SnoozeDropdown, snoozedUntilText } from './SnoozeMenu.js';

/**
 * Set an email aside until a time or a day (SDC-255): in an hour, this evening, tomorrow morning, a date and time you pick. It leaves Needs Me until then, and
 * comes back then, or sooner if someone writes in it. Gmail's own snooze is not in its API, so this is pm's: the email stays in your Gmail inbox.
 * `onSnooze(day, at)` sets it (`null` wakes it now). `labeled` is a button that says "Snooze" instead of the moon.
 */
export default function EmailSnoozeMenu({ email, onSnooze, labeled = false, size = 'sm', disabled = false, buttonProps = {} }) {
  const sleeping = Boolean(email.snoozed_until) && !email.woke;
  const until = snoozedUntilText(email.snoozed_until, email.snoozed_at);
  return (
    <SnoozeDropdown sleeping={sleeping} onSnooze={onSnooze} current={email.snoozed_at} hint="Snooze until… Only in pm: it stays in your Gmail inbox.">
      {labeled ? (
        <Button {...buttonProps} type="button" variant="outline" size={size} disabled={disabled} title="Snooze: set aside until a time or a day"><Moon aria-hidden="true" /> Snooze</Button>
      ) : (
        <Button type="button" variant="ghost" size="icon" className="size-8" disabled={disabled} aria-label={sleeping ? `Snoozed until ${until}. Change the snooze` : `Snooze ${email.subject}`}
          title={sleeping ? `Snoozed until ${until}` : 'Snooze: set aside until a time or a day'}>
          <Moon className={sleeping ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
        </Button>
      )}
    </SnoozeDropdown>
  );
}
