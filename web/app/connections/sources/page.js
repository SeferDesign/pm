import { getApiData } from '../../../lib/api.js';
import { rateLimitLow, rateLimitText, sourceLabels, timeAgo } from '../../../lib/format.js';
import Link from 'next/link';
import { Globe, Link2 } from 'lucide-react';
import BrandIcon from '../../../components/BrandIcon.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import { agentAppLabels, agentAppOptions, editorAppIcons, editorAppLabels, researchAppLabels, researchAppOptions, terminalAppIcons, terminalAppLabels } from '../../../components/agentApps.js';
import DesignTools from '../../../components/DesignTools.js';
import RepoPathSetting from '../../../components/RepoPathSetting.js';
import SettingSelect from '../../../components/SettingSelect.js';
import SyncButton from '../../../components/SyncButton.js';
import { Button } from '../../../components/ui/button.js';
import WebhookHelp from '../../../components/WebhookHelp.js';
import WebhookSetup from '../../../components/WebhookSetup.js';
import { Badge } from '../../../components/ui/badge.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card.js';

export const metadata = { title: 'Sources' };

const setup = {
  github: 'Connect a GitHub account under Accounts (or set GITHUB_TOKEN). Add a repository to a project to follow its issues and pull requests.',
  clickup: 'Connect a ClickUp account under Accounts (or set CLICKUP_API_TOKEN). Add lists, folders or spaces to a project to follow their tasks.',
  linear: 'Connect a Linear account under Accounts (or set LINEAR_API_KEY). Add teams or projects to a project to follow their issues.',
  jira: 'Connect a Jira account (a site, email and API token) under Accounts. Add Jira projects to a project to follow their issues.',
  bitbucket: 'Connect a Bitbucket account (your Atlassian email and an API token with scopes) under Accounts. Add repositories to a project to follow their pull requests and issues. pm only reads Bitbucket.'
};

export default async function SourcesPage() {
  const [session, sync, agentStatus, webhookData, preferences, settings] = await Promise.all([getApiData('/session'), getApiData('/sync'), getApiData('/agent'), getApiData('/webhooks'), getApiData('/preferences'), getApiData('/settings')]);
  if (session.error) return <Notice>{session.error}</Notice>;
  const runs = Object.fromEntries((sync.data || []).map((run) => [run.source, run]));
  const agent = agentStatus.data;
  const hooks = Object.fromEntries((webhookData.data?.webhooks || []).map((hook) => [hook.source, hook]));
  return (
    <>
      <PageHeading title="Sources" description="Where tasks come from (GitHub, ClickUp, Linear, Jira and Bitbucket). Sources tell pm when something changes (live updates) and pm also refreshes them on a timer; sync now to refresh straight away." />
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
                  {run ? `Synced ${timeAgo(run.finished_at)}, ${run.item_count ?? 0} tasks` : 'Not synced yet'}
                  {run && !run.ok && run.last_ok_at ? `. Last worked ${timeAgo(run.last_ok_at)}` : ''}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 px-4 text-sm">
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
                {run?.notes?.length ? (
                  <ul className="grid gap-1 text-warning">
                    {run.notes.map((note) => (
                      <li key={note.scope}><span className="font-medium">{note.name || note.scope}</span>: {note.message}</li>
                    ))}
                  </ul>
                ) : null}
                {rateLimitText(run) ? <p className={rateLimitLow(run) ? 'text-warning' : 'text-muted-foreground'}>{rateLimitLow(run) ? 'Nearly out of API allowance: ' : 'API allowance: '}{rateLimitText(run)}</p> : null}
                {!configured ? <p className="text-muted-foreground">{setup[source]}</p> : null}
                {hooks[source] ? <WebhookSetup source={source} label={label} info={hooks[source]} intervalMinutes={webhookData.data.interval_minutes} fallbackMinutes={webhookData.data.fallback_minutes} /> : null}
                <div className="flex flex-wrap gap-2">
                  <SyncButton source={source} label={`Sync ${label}`} />
                  {source === 'linear' && configured ? <Button asChild size="sm" variant="outline"><Link href="/connections/linear"><Link2 aria-hidden="true" /> Projects and Initiatives</Link></Button> : null}
                </div>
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
            <p className="text-muted-foreground">Runs agents (coding, in T3 Code, Claude Code or Codex; research, in Claude), opens a terminal and the editor on your Mac. Install it with <code>pm agent install</code>.</p>
            <SettingSelect name="agent_app" label="Coding agents in" value={session.data.agent_app || 't3'} options={agentAppLabels}
              icons={Object.fromEntries(agentAppOptions().map((option) => [option.value, option.icon]))} />
            <p className="text-muted-foreground">Where Start Agent runs. Claude Code and Codex start in your terminal, and pm does not follow them afterwards the way it follows T3 Code.</p>
            <SettingSelect name="research_app" label="Research agents in" value={session.data.research_app || 'claude'} options={researchAppLabels}
              icons={Object.fromEntries(researchAppOptions().map((option) => [option.value, option.icon]))} />
            <p className="text-muted-foreground">Where Research with AI runs. It looks the task up on the web and comments the answer on it. A project can use other apps: change them in the project&apos;s settings.</p>
            <DesignTools tools={settings.data?.design_tools} servers={settings.data?.design_tool_servers} />
            <p className="text-muted-foreground">What Design runs in: the AI works in these through their MCP servers on your Mac (Claude Code uses the ones you already set up there, so a local Doop or the Figma connector works as is), then comments what it made on the task and moves it to In Review. It cannot touch your files or run commands.</p>
            <SettingSelect name="terminal_app" label="Open terminal in" endpoint="/preferences" value={preferences.data?.terminal_app || 'rex'} options={terminalAppLabels} icons={terminalAppIcons} />
            <SettingSelect name="editor_app" label="Open editor in" endpoint="/preferences" value={preferences.data?.editor_app || 'zed'} options={editorAppLabels} icons={editorAppIcons} />
            <p className="text-muted-foreground">Your own choices, used by Open in terminal and Open in editor on every task and project. Ghostty, iTerm 2 and Terminal open a new window or tab each time; Rex keeps one session per project.</p>
            <RepoPathSetting value={settings.data?.pm_repo} />
            <p className="text-muted-foreground">Where pm itself is checked out on your Mac. With it set, <em>Update available</em> in the Mac and iPhone apps checks out main, pulls and installs from there (<code>make install-mac</code>, or <code>make install-iphone</code> from the iPhone) through pm agent, asking first if the folder is on another branch. Without it, they open the release.</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
