import { Info } from 'lucide-react';
import { isLocalUrl, webhookHelp } from '../lib/webhooks.js';
import BrandIcon from './BrandIcon.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@seferdesign/ui';

/** How to set up live updates at each source, step by step, on the Sources page. */
export default function WebhookHelp({ url, intervalMinutes, fallbackMinutes }) {
  const local = isLocalUrl(url);
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-base">How to set up live updates</CardTitle>
        <CardDescription>
          Optional. Webhooks update tasks within seconds instead of on the next sync (every {intervalMinutes} minutes, or every {fallbackMinutes} once a source is sending webhooks).
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 px-4 text-sm">
        {local ? (
          <p className="flex gap-2 rounded-md border border-warning/40 bg-warning-soft p-3 text-warning">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>pm is at <code>{new URL(url).origin}</code>, which sources can’t reach, so set up webhooks on the cloud pm. Timed sync works here.</span>
          </p>
        ) : null}
        <p>Webhooks go to <code className="break-all">{url.replace(/\/github$/, '/<source>')}</code>. Copy each source’s address from its card (GitHub and Jira show their secret once you press <strong>Set up live updates</strong>; ClickUp and Linear have a <strong>Create in</strong> button).</p>
        <div className="grid gap-2">
          {Object.entries(webhookHelp).map(([source, help]) => (
            <details key={source} className="rounded-md border border-border px-3 py-2">
              <summary className="flex cursor-pointer select-none items-center gap-2 font-medium"><BrandIcon source={source} />{help.title}</summary>
              <div className="mt-2 grid gap-2">
                <p className="text-muted-foreground">Who can do it: {help.who}</p>
                <ol className="grid list-decimal gap-1.5 pl-5">{help.steps.map((step) => <li key={step}>{step}</li>)}</ol>
                <p className="text-muted-foreground">{help.note}</p>
              </div>
            </details>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
