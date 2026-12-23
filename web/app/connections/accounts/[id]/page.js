import { notFound } from 'next/navigation';
import { getApiData } from '../../../../lib/api.js';
import { accountState } from '../../../../lib/accounts.js';
import { timeAgo } from '../../../../lib/format.js';
import { providerInfo } from '../../../../lib/providers.js';
import { AccountConnection, AccountStatus, DeleteAccount } from '../../../../components/AccountButtons.js';
import AccountMark from '../../../../components/AccountMark.js';
import BizEnvironment from '../../../../components/BizEnvironment.js';
import ConnectedNotice from '../../../../components/ConnectedNotice.js';
import { BackLink, Panel } from '../../../../components/ConnectionRows.js';
import GoogleAccountSwitches from '../../../../components/GoogleAccountSwitches.js';
import Notice from '../../../../components/Notice.js';
import Link from 'next/link';
import { PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Account' };

export default async function AccountPage({ params, searchParams }) {
  const [{ id }, { connected, error: signInError }] = await Promise.all([params, searchParams]);
  const [{ data, error }, { data: preferences }] = await Promise.all([getApiData('/accounts'), getApiData('/preferences')]);
  if (error) return <Notice>{error}</Notice>;
  const account = data.accounts.find((item) => String(item.id) === id);
  if (!account) notFound();
  const info = providerInfo[account.provider];
  const status = data.providers[account.provider];
  const state = accountState(account);
  const use = preferences?.google_accounts?.find((item) => item.account_id === account.id);

  return (
    <>
      <BackLink href="/connections/accounts">Accounts</BackLink>
      <PageHeading title={<span className="flex items-center gap-3"><AccountMark account={account} />{account.login}</span>} description={info.reads}>
        <AccountStatus account={account} />
      </PageHeading>
      <ConnectedNotice connected={connected} error={signInError} />
      <div className="grid max-w-3xl gap-4">
        <Panel title="Connection">
          {state === 'needs_reconnect' && account.status_message ? <p className="text-danger">{account.status_message}</p> : null}
          {state === 'disabled' ? <p className="text-muted-foreground">Disabled. pm does not use it until you enable it.</p> : null}
          <dl className="fact-list">
            <dt>Service</dt><dd>{info.label}{account.token && account.provider === 'github' ? ' (personal access token)' : ''}</dd>
            {account.name && account.name !== account.login ? <><dt>Name</dt><dd>{account.name}</dd></> : null}
            <dt>Connected</dt><dd>{timeAgo(account.created_at)}</dd>
            {account.checked_at ? <><dt>Checked</dt><dd>{timeAgo(account.checked_at)}</dd></> : null}
          </dl>
          <AccountConnection account={account} />
        </Panel>
        {account.provider === 'google' && state !== 'disabled' && use ? (
          <Panel title="Use for you" note={<>Pick planning calendars in <Link href="/plan/settings#calendars" className="underline">Planning Settings</Link>.</>}>
            <GoogleAccountSwitches accountId={account.id} calendar={use.calendar} email={use.email} emailClient={use.email_client} />
          </Panel>
        ) : null}
        {account.provider === 'biz' ? (
          <Panel title="Which Biz"><BizEnvironment environment={status.environment} environments={status.environments} webUrl={status.web_url} connected /></Panel>
        ) : null}
        <Panel title="Delete account" note={`Projects pinned to it use any account. Access isn’t revoked at ${info.label}.`} action={<DeleteAccount account={account} />} />
      </div>
    </>
  );
}
