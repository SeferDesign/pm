import { getApiData } from '../../../lib/api.js';
import { accountState } from '../../../lib/accounts.js';
import { plural, sourceLabels, timeAgo } from '../../../lib/format.js';
import { providerInfo } from '../../../lib/providers.js';
import { sourceSetup, sourceStatus } from '../../../lib/sources.js';
import { AccountStatus } from '../../../components/AccountButtons.js';
import AccountMark from '../../../components/AccountMark.js';
import AddAccountMenu from '../../../components/AddAccountMenu.js';
import BrandIcon from '../../../components/BrandIcon.js';
import ConnectedNotice from '../../../components/ConnectedNotice.js';
import { ConnectionList, ConnectionRow } from '../../../components/ConnectionRows.js';
import Notice from '../../../components/Notice.js';
import SyncButton from '../../../components/SyncButton.js';
import { Badge, buttonVariants, PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Sources' };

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
      <PageHeading title="Sources">{Object.values(session.data.sources).some((value) => value === true) ? <SyncButton label="Sync all" /> : null}</PageHeading>
      <ConnectedNotice connected={connected} error={signInError} />
      <ConnectionList label="Sources">
        {Object.keys(sourceSetup).map((source) => {
          const configured = session.data.sources[source];
          const run = configured ? runs[source] : null;
          const { variant, text } = sourceStatus(configured, run);
          return (
            <ConnectionRow key={source} href={configured ? `/connections/sources/${source}` : `/connections/accounts/new/${source}`} mark={<BrandIcon source={source} className="size-6" />}
              title={sourceLabels[source]}
              detail={run ? `Synced ${timeAgo(run.finished_at)}, ${plural(run.item_count ?? 0, 'task')}` : null}
              status={!configured ? <span className={buttonVariants({ variant: 'outline', size: 'sm' })}>Connect</span> : text === 'Problem' ? <Badge variant={variant}>{text}</Badge> : null} />
          );
        })}
      </ConnectionList>
      <section className="grid max-w-3xl gap-2">
        <div className="section-heading">
          <h2>Accounts</h2>
          {accounts.length ? <AddAccountMenu /> : null}
        </div>
        {accounts.length ? (
          <ConnectionList label="Connected accounts">
            {accounts.map((account) => (
              <ConnectionRow key={account.id} href={`/connections/accounts/${account.id}`} mark={<AccountMark account={account} />}
                title={account.login}
                detail={account.name !== account.login ? account.name : providerInfo[account.provider]?.label}
                status={accountState(account) === 'ok' ? null : <AccountStatus account={account} />} />
            ))}
          </ConnectionList>
        ) : <div><AddAccountMenu /></div>}
      </section>
    </>
  );
}
