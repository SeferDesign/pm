import { getApiData } from '../../lib/api.js';
import { notesAppLabels, rateLimitLow, rateLimitText, sourceLabels, timeAgo } from '../../lib/format.js';
import { Globe } from 'lucide-react';
import BrandIcon from '../../components/BrandIcon.js';
import Notice from '../../components/Notice.js';
import { agentAppLabels, agentAppOptions } from '../../components/agentApps.js';
import SettingSelect from '../../components/SettingSelect.js';
import PageHeading from '../../components/PageHeading.js';
import SyncButton from '../../components/SyncButton.js';
import WebhookHelp from '../../components/WebhookHelp.js';
import WebhookSetup from '../../components/WebhookSetup.js';
import { Badge } from '../../components/ui/badge.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card.js';

export const metadata = { title: 'Sources' };

const setup = {
  markdown: 'Set NOTES_DIR in .env to the folder that holds one folder per client, then restart. Notes are for reading: pm lists them, links them to clients and projects, and opens them in your notes app. It never makes tasks from them.',
  github: 'Connect a GitHub account under Accounts (or set GITHUB_TOKEN). Add a repository to a project to follow its issues and pull requests.',
  clickup: 'Connect a ClickUp account under Accounts (or set CLICKUP_API_TOKEN). Add lists, folders or spaces to a project to follow their tasks.',
  linear: 'Connect a Linear account under Accounts (or set LINEAR_API_KEY). Add teams or projects to a project to follow their issues.',
  jira: 'Connect a Jira account (a site, email and API token) under Accounts. Add Jira projects to a project to follow their issues.'
};

export default async function SourcesPage() {
  const [session, sync, agentStatus, webhookData] = await Promise.all([getApiData('/session'), getApiData('/sync'), getApiData('/agent'), getApiData('/webhooks')]);
  if (session.error) return <Notice>{session.error}</Notice>;
  const runs = Object.fromEntries((sync.data || []).map((run) => [run.source, run]));
  const agent = agentStatus.data;
  const hooks = Object.fromEntries((webhookData.data?.webhooks || []).map((hook) => [hook.source, hook]));
  return (
    <>
      <PageHeading title="Sources" description="Where tasks come from (GitHub, ClickUp, Linear and Jira), and the notes folder, which pm only reads. Sources tell pm when something changes (live updates) and pm also refreshes them on a timer; sync now to refresh straight away." />
      <div className="project-grid">
        {Object.entries(sourceLabels).map(([source, label]) => {
          const run = runs[source];
          const configured = session.data.sources[source];
          return (
            <Card key={source} className="gap-3 py-4">
              <CardHeader className="px-4">
                <CardTitle className="flex items-center gap-2 text-base">
                  <BrandIcon source={source} className="size-5" />{label}
                  <Badge variant={!configured ? 'warning' : run && !run.ok ? 'danger' : 'success'}>{!configured ? 'Not set up' : run && !run.ok ? 'Problem' : 'Ready'}</Badge>
                </CardTitle>
                <CardDescription>
                  {run ? `Synced ${timeAgo(run.finished_at)}${source === 'markdown' ? '' : `, ${run.item_count ?? 0} tasks`}` : 'Not synced yet'}
                  {run && !run.ok && run.last_ok_at ? `. Last worked ${timeAgo(run.last_ok_at)}` : ''}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 px-4 text-sm">
                {source === 'markdown' && session.data.notes_root ? <p className="font-mono text-xs">{session.data.notes_root}</p> : null}
                {source === 'markdown' ? (
                  <SettingSelect name="notes_app" label="Open notes files in" value={session.data.notes_app} options={notesAppLabels} />
                ) : null}
                {source === 'clickup' ? (
                  <SettingSelect name="clickup_links" label="Open ClickUp links in" value={session.data.clickup_links} options={{ app: 'ClickUp app', web: 'Browser' }} icons={{ app: <BrandIcon source="clickup" />, web: <Globe /> }} />
                ) : null}
                {source === 'linear' ? (
                  <SettingSelect name="linear_links" label="Open Linear links in" value={session.data.linear_links} options={{ app: 'Linear app', web: 'Browser' }} icons={{ app: <BrandIcon source="linear" />, web: <Globe /> }} />
                ) : null}
                {run?.problems?.length ? (
                  <ul className="grid gap-1 text-danger">
                    {run.problems.map((problem) => (
                      <li key={problem.scope}><span className="font-medium">{problem.name || problem.scope}</span>: {problem.message}{problem.last_ok_at ? ` (last worked ${timeAgo(problem.last_ok_at)})` : ''}</li>
                    ))}
                  </ul>
                ) : run?.message ? <p className={run.ok ? 'text-muted-foreground' : 'text-danger'}>{run.message}</p> : null}
                {rateLimitText(run) ? <p className={rateLimitLow(run) ? 'text-warning' : 'text-muted-foreground'}>{rateLimitLow(run) ? 'Nearly out of API allowance: ' : 'API allowance: '}{rateLimitText(run)}</p> : null}
                {!configured ? <p className="text-muted-foreground">{setup[source]}</p> : null}
                {hooks[source] ? <WebhookSetup source={source} label={label} info={hooks[source]} intervalMinutes={webhookData.data.interval_minutes} fallbackMinutes={webhookData.data.fallback_minutes} /> : null}
                <div><SyncButton source={source} label={`Sync ${label}`} /></div>
              </CardContent>
            </Card>
          );
        })}
        {webhookData.data?.webhooks?.length ? (
          <WebhookHelp url={webhookData.data.webhooks[0].url} intervalMinutes={webhookData.data.interval_minutes} fallbackMinutes={webhookData.data.fallback_minutes} />
        ) : null}
        <Card className="gap-3 py-4">
          <CardHeader className="px-4">
            <CardTitle className="flex items-center gap-2 text-base">pm agent <Badge variant={agent?.online ? 'success' : 'warning'}>{agent?.online ? 'Running' : 'Not running'}</Badge></CardTitle>
            <CardDescription>{agent?.seen_at ? `Last seen ${timeAgo(agent.seen_at)}${agent.host ? ` on ${agent.host}` : ''}` : 'Never seen'}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 px-4 text-sm">
            <p className="text-muted-foreground">Starts agents (in T3 Code, Claude Code or Codex), Rex tabs and the editor on your Mac. Install it with <code>pm agent install</code>.</p>
            <SettingSelect name="agent_app" label="Start agents in" value={session.data.agent_app || 't3'} options={agentAppLabels}
              icons={Object.fromEntries(agentAppOptions().map((option) => [option.value, option.icon]))} />
            <p className="text-muted-foreground">A project can use another app: change it in the project&apos;s settings. Claude Code and Codex start in a Rex tab, and pm does not follow them afterwards the way it follows T3 Code.</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
