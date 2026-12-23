import { getApiData } from '../../../lib/api.js';
import { rateLimitLow, rateLimitText, sourceLabels, timeAgo } from '../../../lib/format.js';
import { Globe } from 'lucide-react';
import BrandIcon from '../../../components/BrandIcon.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import { agentAppLabels, agentAppOptions, editorAppIcons, editorAppLabels, researchAppLabels, researchAppOptions, terminalAppIcons, terminalAppLabels } from '../../../components/agentApps.js';
import DesignTools from '../../../components/DesignTools.js';
import RepoPathSetting from '../../../components/RepoPathSetting.js';
import SettingSelect from '../../../components/SettingSelect.js';
import SyncButton from '../../../components/SyncButton.js';
import WebhookHelp from '../../../components/WebhookHelp.js';
import WebhookSetup from '../../../components/WebhookSetup.js';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@seferdesign/ui';

export const metadata = { title: 'Sources' };

const setup = {
  github: 'Connect GitHub under Accounts (or set GITHUB_TOKEN), then add repositories to projects.',
  clickup: 'Connect ClickUp under Accounts (or set CLICKUP_API_TOKEN), then add lists to projects.',
  linear: 'Connect Linear under Accounts (or set LINEAR_API_KEY), then add teams to projects.',
  jira: 'Connect Jira under Accounts, then add Jira projects to projects.',
  bitbucket: 'Connect Bitbucket under Accounts, then add repositories to projects. Read-only.'
};

export default async function SourcesPage() {
  const [session, sync, agentStatus, webhookData, preferences, settings] = await Promise.all([getApiData('/session'), getApiData('/sync'), getApiData('/agent'), getApiData('/webhooks'), getApiData('/preferences'), getApiData('/settings')]);
  if (session.error) return <Notice>{session.error}</Notice>;
  const runs = Object.fromEntries((sync.data || []).map((run) => [run.source, run]));
  const agent = agentStatus.data;
  const hooks = Object.fromEntries((webhookData.data?.webhooks || []).map((hook) => [hook.source, hook]));
  return (
    <>
      <PageHeading title="Sources" description="Sources refresh automatically. Sync to refresh now." />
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
            <p className="text-muted-foreground">Runs agents, the terminal and the editor on your Mac. Install with <code>pm agent install</code>.</p>
            <SettingSelect name="agent_app" label="Coding agents in" value={session.data.agent_app || 't3'} options={agentAppLabels}
              icons={Object.fromEntries(agentAppOptions().map((option) => [option.value, option.icon]))} />
            <p className="text-muted-foreground">Where Start Agent runs. pm only follows T3 Code.</p>
            <SettingSelect name="research_app" label="Research agents in" value={session.data.research_app || 'claude'} options={researchAppLabels}
              icons={Object.fromEntries(researchAppOptions().map((option) => [option.value, option.icon]))} />
            <p className="text-muted-foreground">Where Research with AI runs. Projects can override it.</p>
            <DesignTools tools={settings.data?.design_tools} servers={settings.data?.design_tool_servers} />
            <p className="text-muted-foreground">Design uses these through Claude Code’s MCP servers. It can’t touch your files or run commands.</p>
            <SettingSelect name="terminal_app" label="Open terminal in" endpoint="/preferences" value={preferences.data?.terminal_app || 'rex'} options={terminalAppLabels} icons={terminalAppIcons} />
            <SettingSelect name="editor_app" label="Open editor in" endpoint="/preferences" value={preferences.data?.editor_app || 'zed'} options={editorAppLabels} icons={editorAppIcons} />
            <p className="text-muted-foreground">Used by Open in terminal and Open in editor.</p>
            <RepoPathSetting value={settings.data?.pm_repo} />
            <p className="text-muted-foreground">Your pm checkout. With it set, <em>Update available</em> in the Mac and iPhone apps installs from main (<code>make install-mac</code>, or <code>make install-iphone</code> from the iPhone) via pm agent, asking first if on another branch. Without it, they open the release.</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
