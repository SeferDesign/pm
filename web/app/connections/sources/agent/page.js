import { getApiData } from '../../../../lib/api.js';
import { timeAgo } from '../../../../lib/format.js';
import { agentAppLabels, agentAppOptions, editorAppIcons, editorAppLabels, researchAppLabels, researchAppOptions, terminalAppIcons, terminalAppLabels } from '../../../../components/agentApps.js';
import { BackLink, Panel } from '../../../../components/ConnectionRows.js';
import DesignTools from '../../../../components/DesignTools.js';
import Notice from '../../../../components/Notice.js';
import RepoPathSetting from '../../../../components/RepoPathSetting.js';
import SettingSelect from '../../../../components/SettingSelect.js';
import { Badge, PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'pm agent' };

export default async function AgentPage() {
  const [session, agentStatus, preferences, settings] = await Promise.all([getApiData('/session'), getApiData('/agent'), getApiData('/preferences'), getApiData('/settings')]);
  if (session.error) return <Notice>{session.error}</Notice>;
  const agent = agentStatus.data;
  return (
    <>
      <BackLink href="/connections/sources">Sources</BackLink>
      <PageHeading title="pm agent" description="Runs agents, the terminal and the editor on your Mac.">
        <Badge variant={agent?.online ? 'success' : 'warning'}>{agent?.online ? 'Running' : 'Not running'}</Badge>
      </PageHeading>
      <div className="grid max-w-3xl gap-4">
        <Panel title="Status">
          <p>{agent?.seen_at ? `Last seen ${timeAgo(agent.seen_at)}${agent.host ? ` on ${agent.host}` : ''}.` : <>Never seen. Install with <code>pm agent install</code>.</>}</p>
          {agent?.standby ? <p>{`Standby${agent.standby.host ? ` on ${agent.standby.host}` : ''}: ${agent.standby.online ? 'ready' : `last seen ${timeAgo(agent.standby.seen_at)}`}.`}</p> : null}
        </Panel>
        <Panel title="Agents">
          <SettingSelect name="agent_app" label="Coding agents in" value={session.data.agent_app || 't3'} options={agentAppLabels}
            icons={Object.fromEntries(agentAppOptions().map((option) => [option.value, option.icon]))} />
          <p className="text-muted-foreground">pm only follows T3 Code.</p>
          <SettingSelect name="research_app" label="Research agents in" value={session.data.research_app || 'claude'} options={researchAppLabels}
            icons={Object.fromEntries(researchAppOptions().map((option) => [option.value, option.icon]))} />
          <p className="text-muted-foreground">Projects can override these.</p>
        </Panel>
        <Panel title="Design">
          {settings.error ? <Notice>{settings.error}</Notice> : <DesignTools tools={settings.data.design_tools} servers={settings.data.design_tool_servers} />}
          <p className="text-muted-foreground">Design uses these through Claude Code’s MCP servers. It can’t touch your files or run commands.</p>
        </Panel>
        <Panel title="Open in">
          <SettingSelect name="terminal_app" label="Terminal" endpoint="/preferences" value={preferences.data?.terminal_app || 'rex'} options={terminalAppLabels} icons={terminalAppIcons} />
          <SettingSelect name="editor_app" label="Editor" endpoint="/preferences" value={preferences.data?.editor_app || 'zed'} options={editorAppLabels} icons={editorAppIcons} />
        </Panel>
        <Panel title="Updates">
          <RepoPathSetting value={settings.data?.pm_repo} />
          <p className="text-muted-foreground">With it set, <em>Update available</em> in the Mac and iPhone apps installs from main via pm agent. Without it, the release opens.</p>
        </Panel>
      </div>
    </>
  );
}
