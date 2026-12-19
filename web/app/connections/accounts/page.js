import { getApiData } from '../../../lib/api.js';
import { timeAgo } from '../../../lib/format.js';
import { AccountActions, AccountStatus, ConnectButton } from '../../../components/AccountButtons.js';
import { accountState } from '../../../lib/accounts.js';
import GoogleAccountSwitches from '../../../components/GoogleAccountSwitches.js';
import JiraConnectForm from '../../../components/JiraConnectForm.js';
import TokenConnectForm from '../../../components/TokenConnectForm.js';
import BizEnvironment from '../../../components/BizEnvironment.js';
import Link from 'next/link';
import BrandIcon from '../../../components/BrandIcon.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import { Badge } from '../../../components/ui/badge.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card.js';

export const metadata = { title: 'Accounts' };

const about = {
  github: { label: 'GitHub', reads: 'open issues and pull requests', env: 'GITHUB_TOKEN (or `gh auth token`)', prefix: 'GITHUB' },
  clickup: { label: 'ClickUp', reads: 'open tasks in the lists, folders and spaces you follow', env: 'CLICKUP_API_TOKEN', prefix: 'CLICKUP' },
  linear: { label: 'Linear', reads: 'open issues in the teams and projects you follow', env: 'LINEAR_API_KEY', prefix: 'LINEAR' },
  jira: { label: 'Jira', reads: 'open issues in the Jira projects you follow', env: null, prefix: 'JIRA' },
  bitbucket: { label: 'Bitbucket', reads: 'open pull requests and issues in the repositories you follow', env: null, prefix: 'BITBUCKET' },
  google: { label: 'Google', reads: 'your calendars, to plan around your meetings, and your Gmail inbox, to show it on Needs Me', env: null, prefix: 'GOOGLE' },
  biz: { label: 'Biz (optional)', reads: 'your clients, to create pm clients from them or tie yours to them', env: null, prefix: 'BIZ' }
};

export default async function AccountsPage({ searchParams }) {
  const { connected, error: signInError } = await searchParams;
  const [{ data, error }, { data: preferences }] = await Promise.all([getApiData('/accounts'), getApiData('/preferences')]);
  if (error) return <Notice>{error}</Notice>;
  const [connectedProvider, connectedLogin] = (connected || '').split(':');

  return (
    <>
      <PageHeading title="Accounts" description="Connect as many GitHub, ClickUp, Linear, Jira and Bitbucket accounts as you work in. A project reads its repository, lists or teams with the account you pick for it, or with whichever connected account can see it." />
      {signInError ? <Notice title="Sign-in did not finish">{signInError}</Notice> : null}
      {connected ? <p className="text-sm text-success">Connected {about[connectedProvider]?.label} {connectedLogin}. {connectedProvider === 'google' ? 'Choose whether to use its calendars and its email below, and which calendars to plan around in Planning settings.' : 'Its projects are syncing now.'}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {Object.entries(about).map(([provider, info]) => {
          const status = data.providers[provider];
          const accounts = data.accounts.filter((account) => account.provider === provider);
          return (
            <Card key={provider} className="min-w-0 gap-3 py-4">
              <CardHeader className="px-4">
                <CardTitle className="flex items-center gap-2 text-base"><BrandIcon source={provider} className="size-5" />{info.label}</CardTitle>
                <CardDescription>{provider === 'biz'
                  ? `pm reads ${info.reads}. Nothing is ever written to Biz.`
                  : provider === 'google'
                    ? `pm reads ${info.reads}. It adds calendar events only when you book a plan, and changes mail only when you archive, reply to or delete a conversation.`
                  : provider === 'bitbucket'
                    ? `pm reads ${info.reads}, and changes nothing at Bitbucket.`
                  : `pm reads ${info.reads}, and changes them only when you start, finish, reopen or close one as not planned.`}</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 px-4 text-sm">
                {accounts.length ? (
                  <ul className="min-w-0 divide-y divide-border rounded-md border border-border">
                    {accounts.map((account) => (
                      <li key={account.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 px-3 py-2">
                        <div className="flex items-center gap-3">
                          {account.avatar_url ? <img src={account.avatar_url} alt="" className="size-7 rounded-full" /> : <span className="size-7 rounded-full bg-muted" />}
                          <div className="min-w-0 flex-1">
                            <div className="font-medium">{account.login} <span className="font-normal text-muted-foreground">#{account.id}</span>{account.token && provider === 'github' ? <Badge variant="outline" className="ml-2 align-middle">Token</Badge> : null}</div>
                            <div className="truncate text-xs text-muted-foreground">{account.name && account.name !== account.login ? `${account.name} · ` : ''}connected {timeAgo(account.created_at)}</div>
                          </div>
                          <AccountStatus account={account} />
                        </div>
                        {accountState(account) === 'needs_reconnect' && account.status_message ? <p className="text-xs text-danger">{account.status_message}</p> : null}
                        {accountState(account) === 'ok' && account.checked_at ? <p className="text-xs text-muted-foreground">Checked {timeAgo(account.checked_at)}.</p> : null}
                        {accountState(account) === 'disabled' ? <p className="text-xs text-muted-foreground">pm is not using this account. Enable it to test it and start using it again.</p> : null}
                        {provider === 'google' && accountState(account) !== 'disabled' ? (() => {
                          const use = preferences?.google_accounts?.find((item) => item.account_id === account.id);
                          return use ? <GoogleAccountSwitches accountId={account.id} calendar={use.calendar} email={use.email} /> : null;
                        })() : null}
                        <AccountActions account={account} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-muted-foreground">No {info.label} accounts connected.</p>}
                {provider === 'google' && accounts.length ? (
                  <p className="text-muted-foreground">What each account is used for (its calendars, its email) is each person&apos;s own choice, set with the boxes above. Which calendars to plan around, and where planned events go, is set in <Link href="/plan/settings#calendars" className="underline">Planning Settings</Link>.</p>
                ) : null}
                {provider === 'biz' ? <BizEnvironment environment={status.environment} environments={status.environments} webUrl={status.web_url} connected={accounts.length > 0} /> : null}
                {provider === 'biz' && !accounts.length ? <p className="text-muted-foreground">pm registers itself with Biz the first time (local Biz has to be running); you approve it on Biz&apos;s own page.</p> : null}
                {status.environment_token ? (
                  <p className="text-muted-foreground"><Badge variant="outline">Fallback</Badge> {info.env} is set, and is tried after connected accounts.</p>
                ) : null}
                {status.token_connect ? (
                  provider === 'jira' ? <JiraConnectForm /> : <TokenConnectForm provider={provider} />
                ) : status.oauth ? (
                  <div><ConnectButton provider={provider} /></div>
                ) : (
                  <div className="grid gap-2 text-muted-foreground">
                    <p>To connect accounts, register an OAuth app with {info.label} using this callback URL:</p>
                    <code className="overflow-x-auto rounded bg-muted px-2 py-1 text-xs text-foreground">{status.redirect_uri}</code>
                    <p>Then set <code>{info.prefix}_CLIENT_ID</code> and <code>{info.prefix}_CLIENT_SECRET</code> in <code>.env</code> and run <code>npm run restart</code>. See docs/accounts.md.</p>
                  </div>
                )}
                {status.token_option ? (
                  <details className="grid gap-2 rounded-md border border-border px-3 py-2" open={!status.oauth && !accounts.length}>
                    <summary className="cursor-pointer font-medium">Or connect with a personal access token</summary>
                    <div className="mt-2"><TokenConnectForm provider={provider} /></div>
                  </details>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
