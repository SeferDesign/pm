import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Globe, Plus } from 'lucide-react';
import { getApiData } from '../../../../lib/api.js';
import { rateLimitLow, rateLimitText, sourceLabels, timeAgo } from '../../../../lib/format.js';
import { sourceSetup, sourceStatus } from '../../../../lib/sources.js';
import { AccountStatus } from '../../../../components/AccountButtons.js';
import AccountMark from '../../../../components/AccountMark.js';
import BrandIcon from '../../../../components/BrandIcon.js';
import { BackLink, ConnectionList, ConnectionRow, Panel } from '../../../../components/ConnectionRows.js';
import Notice from '../../../../components/Notice.js';
import SettingSelect from '../../../../components/SettingSelect.js';
import SyncButton from '../../../../components/SyncButton.js';
import WebhookSetup from '../../../../components/WebhookSetup.js';
import { Badge, Button, PageHeading } from '@seferdesign/ui';

export async function generateMetadata({ params }) {
  const { source } = await params;
  return { title: sourceLabels[source] || 'Source' };
}

export default async function SourcePage({ params }) {
  const { source } = await params;
  if (!Object.hasOwn(sourceSetup, source)) notFound();
  const label = sourceLabels[source];
  const [session, sync, webhookData, accounts] = await Promise.all([getApiData('/session'), getApiData('/sync'), getApiData('/webhooks'), getApiData('/accounts')]);
  if (session.error) return <Notice>{session.error}</Notice>;
  const run = (sync.data || []).find((item) => item.source === source);
  const configured = session.data.sources[source];
  const { variant, text } = sourceStatus(configured, run);
  const hook = webhookData.data?.webhooks.find((item) => item.source === source);
  const connected = (accounts.data?.accounts || []).filter((account) => account.provider === source);
  const links = `${source}_links`;
  return (
    <>
      <BackLink href="/connections/sources">Sources</BackLink>
      <PageHeading title={<span className="flex items-center gap-3"><BrandIcon source={source} className="size-7" />{label}</span>}>
        <Badge variant={variant}>{text}</Badge>
        <SyncButton source={source} label="Sync" />
      </PageHeading>
      <div className="grid max-w-3xl gap-4">
        <Panel title="Sync">
          {!configured ? <p className="text-muted-foreground">{sourceSetup[source]}</p> : null}
          <dl className="fact-list">
            <dt>Last synced</dt><dd>{run ? timeAgo(run.finished_at) : 'Not synced yet'}</dd>
            {run && !run.ok && run.last_ok_at ? <><dt>Last worked</dt><dd>{timeAgo(run.last_ok_at)}</dd></> : null}
            {run ? <><dt>Tasks</dt><dd>{run.item_count ?? 0}</dd></> : null}
            {rateLimitText(run) ? <><dt>API allowance</dt><dd className={rateLimitLow(run) ? 'text-warning' : undefined}>{rateLimitLow(run) ? 'Nearly out: ' : ''}{rateLimitText(run)}</dd></> : null}
          </dl>
          {run?.problems?.length ? (
            <ul className="grid gap-1 text-danger">
              {run.problems.map((problem) => (
                <li key={problem.scope}><span className="font-medium">{problem.name || problem.scope}</span>: {problem.message}{problem.last_ok_at ? ` (last worked ${timeAgo(problem.last_ok_at)})` : ''}</li>
              ))}
            </ul>
          ) : run?.message ? <p className={run.ok ? 'text-muted-foreground' : 'text-danger'}>{run.message}</p> : null}
          {run?.notes?.length ? (
            <ul className="grid gap-1 text-warning">
              {run.notes.map((note) => <li key={note.scope}><span className="font-medium">{note.name || note.scope}</span>: {note.message}</li>)}
            </ul>
          ) : null}
        </Panel>
        <Panel title="Accounts" action={<Button asChild size="sm" variant="outline"><Link href={`/connections/accounts/new/${source}`}><Plus aria-hidden="true" /> Add account</Link></Button>}>
          {connected.length ? (
            <ConnectionList label={`${label} accounts`}>
              {connected.map((account) => (
                <ConnectionRow key={account.id} href={`/connections/accounts/${account.id}`} mark={<AccountMark account={account} />} title={account.login}
                  detail={account.name !== account.login ? account.name : null} status={<AccountStatus account={account} />} />
              ))}
            </ConnectionList>
          ) : <p className="text-muted-foreground">No {label} accounts connected.</p>}
        </Panel>
        {links in session.data ? (
          <Panel title="Links">
            <SettingSelect name={links} label={`Open ${label} links in`} value={session.data[links]} options={{ app: `${label} app`, web: 'Browser' }} icons={{ app: <BrandIcon source={source} />, web: <Globe /> }} />
          </Panel>
        ) : null}
        {hook ? <WebhookSetup source={source} label={label} info={hook} intervalMinutes={webhookData.data.interval_minutes} fallbackMinutes={webhookData.data.fallback_minutes} /> : null}
      </div>
    </>
  );
}
