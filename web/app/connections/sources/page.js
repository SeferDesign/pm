import { getApiData } from '../../../lib/api.js';
import { accountState } from '../../../lib/accounts.js';
import { plural, sourceLabels, timeAgo } from '../../../lib/format.js';
import { providerInfo } from '../../../lib/providers.js';
import { sourceSetup } from '../../../lib/sources.js';
import AccountMark from '../../../components/AccountMark.js';
import AddAccountMenu from '../../../components/AddAccountMenu.js';
import BrandIcon from '../../../components/BrandIcon.js';
import ConnectedNotice from '../../../components/ConnectedNotice.js';
import { ConnectionList } from '../../../components/ConnectionRows.js';
import { AccountRow, SourceRow } from '../../../components/SourceRows.js';
import Notice from '../../../components/Notice.js';
import { buttonVariants, PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Sources' };

const statusText = { disabled: 'Disabled', needs_reconnect: 'Needs reconnecting', unknown: 'Not checked yet' };

export default async function SourcesPage({ searchParams }) {
  const { connected, error: signInError } = await searchParams;
  const [session, sync, accountData] = await Promise.all([getApiData('/session'), getApiData('/sync'), getApiData('/accounts')]);
  if (session.error) return <Notice>{session.error}</Notice>;
  if (accountData.error) return <Notice>{accountData.error}</Notice>;
  const runs = Object.fromEntries((sync.data || []).map((run) => [run.source, run]));
  const order = Object.keys(providerInfo);
  const accounts = [...accountData.data.accounts].sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider) || a.id - b.id);
  return (
    <>
      <PageHeading title="Sources" />
      <ConnectedNotice connected={connected} error={signInError} />
      <ConnectionList label="Sources">
        {Object.keys(sourceSetup).map((source) => {
          const configured = session.data.sources[source];
          const run = configured ? runs[source] : null;
                    const failed = run && !run.ok;
          const own = accounts.filter((account) => account.provider === source);
          return (
            <SourceRow key={source} source={source} configured={Boolean(configured)} account={own.find((account) => accountState(account) === 'needs_reconnect') ?? own[0] ?? null}
              href={configured ? `/connections/sources/${source}` : `/connections/accounts/new/${source}`} mark={<BrandIcon source={source} className="size-6" />}
              title={sourceLabels[source]}
              detail={failed ? [run.problems?.[0]?.message || run.message || 'Sync failed', run.last_ok_at && `last worked ${timeAgo(run.last_ok_at)}`].filter(Boolean).join(', ')
                : run ? `Synced ${timeAgo(run.finished_at)}, ${plural(run.item_count ?? 0, 'task')}` : null}
              detailClass={failed ? 'text-danger' : undefined}
              status={configured ? null : <span className={buttonVariants({ variant: 'ghost', size: 'sm' })}>Connect</span>} />
          );
        })}
      </ConnectionList>
      <section className="grid gap-2">
        <div className="section-heading">
          <h2>Accounts</h2>
          {accounts.length ? <AddAccountMenu /> : null}
        </div>
        {accounts.length ? (
          <ConnectionList label="Connected accounts">
            {accounts.map((account) => (
              <AccountRow key={account.id} account={account} href={`/connections/accounts/${account.id}`} mark={<AccountMark account={account} />}
                title={account.login}
                detail={[account.name !== account.login ? account.name : providerInfo[account.provider]?.label, accountState(account) === 'ok' ? null : statusText[accountState(account)]].filter(Boolean).join(', ')}
                detailClass={accountState(account) === 'needs_reconnect' ? 'text-danger' : undefined} />
            ))}
          </ConnectionList>
        ) : <div><AddAccountMenu /></div>}
      </section>
    </>
  );
}
