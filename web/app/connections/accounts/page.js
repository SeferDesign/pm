import { getApiData } from '../../../lib/api.js';
import { providerInfo } from '../../../lib/providers.js';
import { AccountStatus } from '../../../components/AccountButtons.js';
import AccountMark from '../../../components/AccountMark.js';
import AddAccountMenu from '../../../components/AddAccountMenu.js';
import ConnectedNotice from '../../../components/ConnectedNotice.js';
import { ConnectionList, ConnectionRow } from '../../../components/ConnectionRows.js';
import Notice from '../../../components/Notice.js';
import { PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Accounts' };

export default async function AccountsPage({ searchParams }) {
  const { connected, error: signInError } = await searchParams;
  const { data, error } = await getApiData('/accounts');
  if (error) return <Notice>{error}</Notice>;
  const order = Object.keys(providerInfo);
  const accounts = [...data.accounts].sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider) || a.id - b.id);

  return (
    <>
      <PageHeading title="Accounts"><AddAccountMenu /></PageHeading>
      <ConnectedNotice connected={connected} error={signInError} />
      {accounts.length ? (
        <ConnectionList label="Connected accounts">
          {accounts.map((account) => (
            <ConnectionRow key={account.id} href={`/connections/accounts/${account.id}`} mark={<AccountMark account={account} />}
              title={account.login}
              detail={[providerInfo[account.provider]?.label, account.name !== account.login ? account.name : null].filter(Boolean).join(' · ')}
              status={<AccountStatus account={account} />} />
          ))}
        </ConnectionList>
      ) : <p className="text-sm text-muted-foreground">No accounts connected.</p>}
    </>
  );
}
