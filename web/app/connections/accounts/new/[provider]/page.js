import { notFound } from 'next/navigation';
import { getApiData } from '../../../../../lib/api.js';
import { providerInfo } from '../../../../../lib/providers.js';
import { ConnectButton } from '../../../../../components/AccountButtons.js';
import BizEnvironment from '../../../../../components/BizEnvironment.js';
import BrandIcon from '../../../../../components/BrandIcon.js';
import { BackLink, Panel } from '../../../../../components/ConnectionRows.js';
import JiraConnectForm from '../../../../../components/JiraConnectForm.js';
import Notice from '../../../../../components/Notice.js';
import TokenConnectForm from '../../../../../components/TokenConnectForm.js';
import { PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Connect account' };

export default async function ConnectAccountPage({ params }) {
  const { provider } = await params;
  const info = providerInfo[provider];
  if (!info) notFound();
  const { data, error } = await getApiData('/accounts');
  if (error) return <Notice>{error}</Notice>;
  const status = data.providers[provider];
  const connected = data.accounts.some((account) => account.provider === provider);

  return (
    <>
      <BackLink href="/connections/accounts">Accounts</BackLink>
      <PageHeading title={<span className="flex items-center gap-3"><BrandIcon source={provider} className="size-7" />Connect {info.label}</span>} description={info.reads} />
      <div className="grid max-w-3xl gap-4">
        {provider === 'biz' ? (
          <Panel title="Which Biz"><BizEnvironment environment={status.environment} environments={status.environments} webUrl={status.web_url} connected={connected} /></Panel>
        ) : null}
        {status.token_connect ? (
          <Panel title="API token">{provider === 'jira' ? <JiraConnectForm done="/connections/accounts" /> : <TokenConnectForm provider={provider} done="/connections/accounts" />}</Panel>
        ) : status.oauth ? (
          <Panel title="Sign in" note={provider === 'biz' ? 'Local Biz must be running.' : null}><div><ConnectButton provider={provider} /></div></Panel>
        ) : (
          <Panel title="Set up sign-in">
            <p>Register an OAuth app at {info.label} with this callback URL:</p>
            <code className="overflow-x-auto rounded bg-muted px-2 py-1 text-xs">{status.redirect_uri}</code>
            <p>Then set <code>{info.prefix}_CLIENT_ID</code> and <code>{info.prefix}_CLIENT_SECRET</code> in <code>.env</code> and run <code>npm run restart</code>. See docs/accounts.md.</p>
          </Panel>
        )}
        {status.token_option ? (
          <Panel title="Or use a personal access token"><TokenConnectForm provider={provider} done="/connections/accounts" /></Panel>
        ) : null}
        {status.environment_token ? <p className="text-sm text-muted-foreground">{info.env} is set, and is tried after connected accounts.</p> : null}
      </div>
    </>
  );
}
