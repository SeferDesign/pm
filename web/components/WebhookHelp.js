import { Info } from 'lucide-react';
import { isLocalUrl, webhookHelp } from '../lib/webhooks.js';
import BrandIcon from './BrandIcon.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.js';

/** How to set up live updates at each source, step by step, on the Sources page. */
export default function WebhookHelp({ url, intervalMinutes, fallbackMinutes }) {
  const local = isLocalUrl(url);
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-base">How to set up live updates</CardTitle>
        <CardDescription>
          A webhook is how GitHub, Linear, ClickUp or Jira tells pm that something changed, so tasks update within seconds instead of on the next sync
          (every {intervalMinutes} minutes, or every {fallbackMinutes} once a source is sending webhooks). They are optional: if you cannot set one up, the timed sync keeps working.
          pm only believes a webhook that is signed with a secret it knows: it makes one for GitHub and Jira, and keeps the ones it gets when it makes ClickUp's and Linear's webhooks for you (or takes the one Linear shows if you add the webhook by hand).
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 px-4 text-sm">
        {local ? (
          <p className="flex gap-2 rounded-md border border-warning/40 bg-warning-soft p-3 text-warning">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>This pm is at <code>{new URL(url).origin}</code>, which GitHub, Linear, ClickUp and Jira cannot reach from the internet, so they cannot send it webhooks. Set them up on the cloud pm, whose API has a public address. Here, the timed sync does the job.</span>
          </p>
        ) : null}
        <p>Webhooks go to <code className="break-all">{url.replace(/\/github$/, '/<source>')}</code>. Each source&apos;s card has the exact address and a copy button (GitHub and Jira show their secret once you press <strong>Set up live updates</strong>; ClickUp and Linear have a <strong>Create in</strong> button).</p>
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
        <p className="text-muted-foreground">From a terminal: <code>pm webhooks</code> lists each source&apos;s status, and <code>pm webhooks github --new-secret</code> makes a secret, and <code>pm webhooks linear --secret &lt;secret&gt;</code> saves Linear&apos;s. The same steps are in <code>docs/sources.md</code> in the repository.</p>
      </CardContent>
    </Card>
  );
}
