import { getApiData } from '../../lib/api.js';
import { timeAgo } from '../../lib/format.js';
import { ConnectButton, DisconnectButton } from '../../components/AccountButtons.js';
import JiraConnectForm from '../../components/JiraConnectForm.js';
import BizEnvironment from '../../components/BizEnvironment.js';
import CalendarPicker from '../../components/CalendarPicker.js';
import BrandIcon from '../../components/BrandIcon.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import { Badge } from '../../components/ui/badge.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card.js';

export const metadata = { title: 'Accounts' };

const about = {
  github: { label: 'GitHub', reads: 'open issues and pull requests', env: 'GITHUB_TOKEN (or `gh auth token`)', prefix: 'GITHUB' },
  clickup: { label: 'ClickUp', reads: 'open tasks in the lists, folders and spaces you follow', env: 'CLICKUP_API_TOKEN', prefix: 'CLICKUP' },
  linear: { label: 'Linear', reads: 'open issues in the teams and projects you follow', env: 'LINEAR_API_KEY', prefix: 'LINEAR' },
  jira: { label: 'Jira', reads: 'open issues in the Jira projects you follow', env: null, prefix: 'JIRA' },
  google: { label: 'Google Calendar', reads: 'your calendars, to plan around your meetings', env: null, prefix: 'GOOGLE' },
  biz: { label: 'Biz (optional)', reads: 'your clients, to create pm clients from them or tie yours to them', env: null, prefix: 'BIZ' }
};

export default async function AccountsPage({ searchParams }) {
  const { connected, error: signInError } = await searchParams;
  const { data, error } = await getApiData('/accounts');
  if (error) return <Notice>{error}</Notice>;
  const [connectedProvider, connectedLogin] = (connected || '').split(':');
  const hasGoogle = data.accounts.some((account) => account.provider === 'google');
  const calendarData = hasGoogle ? (await getApiData('/calendars')).data : null;
  const calendars = calendarData?.calendars ?? [];

  return (
    <>
      <PageHeading title="Accounts" description="Connect as many GitHub, ClickUp, Linear and Jira accounts as you work in. A project reads its repository, lists or teams with the account you pick for it, or with whichever connected account can see it." />
      {signInError ? <Notice title="Sign-in did not finish">{signInError}</Notice> : null}
      {connected ? <p className="text-sm text-success">Connected {about[connectedProvider]?.label} {connectedLogin}. {connectedProvider === 'google' ? 'Choose which of its calendars to plan around below.' : 'Its projects are syncing now.'}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {Object.entries(about).map(([provider, info]) => {
          const status = data.providers[provider];
          const accounts = data.accounts.filter((account) => account.provider === provider);
          return (
            <Card key={provider} className="gap-3 py-4">
              <CardHeader className="px-4">
                <CardTitle className="flex items-center gap-2 text-base"><BrandIcon source={provider} className="size-5" />{info.label}</CardTitle>
                <CardDescription>{provider === 'biz'
                  ? `pm reads ${info.reads}. Nothing is ever written to Biz.`
                  : provider === 'google'
                    ? `pm reads ${info.reads}, and adds events only when you book a plan.`
                  : `pm reads ${info.reads}, and changes them only when you start, finish, reopen or drop one.`}</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 px-4 text-sm">
                {accounts.length ? (
                  <ul className="divide-y divide-border rounded-md border border-border">
                    {accounts.map((account) => (
                      <li key={account.id} className="flex items-center gap-3 px-3 py-2">
                        {account.avatar_url ? <img src={account.avatar_url} alt="" className="size-7 rounded-full" /> : <span className="size-7 rounded-full bg-muted" />}
                        <div className="min-w-0 flex-1">
                          <div className="font-medium">{account.login} <span className="font-normal text-muted-foreground">#{account.id}</span></div>
                          <div className="truncate text-xs text-muted-foreground">{account.name && account.name !== account.login ? `${account.name} · ` : ''}connected {timeAgo(account.created_at)}</div>
                        </div>
                        <DisconnectButton account={account} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-muted-foreground">No {info.label} accounts connected.</p>}
                {provider === 'google' && accounts.length ? (
                  <div className="grid gap-2">
                    <h3 className="text-sm font-medium">Calendars to plan around</h3>
                    <CalendarPicker key={calendars.map((calendar) => calendar.id).join(',')} calendars={calendars} target={calendarData?.target ?? null} />
                  </div>
                ) : null}
                {provider === 'biz' ? <BizEnvironment environment={status.environment} environments={status.environments} webUrl={status.web_url} connected={accounts.length > 0} /> : null}
                {provider === 'biz' && !accounts.length ? <p className="text-muted-foreground">pm registers itself with Biz the first time (local Biz has to be running); you approve it on Biz&apos;s own page.</p> : null}
                {status.environment_token ? (
                  <p className="text-muted-foreground"><Badge variant="outline">Fallback</Badge> {info.env} is set, and is tried after connected accounts.</p>
                ) : null}
                {status.token_connect ? (
                  <JiraConnectForm />
                ) : status.oauth ? (
                  <div><ConnectButton provider={provider} /></div>
                ) : (
                  <div className="grid gap-2 text-muted-foreground">
                    <p>To connect accounts, register an OAuth app with {info.label} using this callback URL:</p>
                    <code className="rounded bg-muted px-2 py-1 text-xs text-foreground">{status.redirect_uri}</code>
                    <p>Then set <code>{info.prefix}_CLIENT_ID</code> and <code>{info.prefix}_CLIENT_SECRET</code> in <code>.env</code> and run <code>npm run restart</code>. See docs/accounts.md.</p>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
