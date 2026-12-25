import { getApiData } from '../../../../lib/api.js';
import { timeAgo } from '../../../../lib/format.js';
import { agentAppLabels, agentAppOptions, editorAppIcons, editorAppLabels, researchAppLabels, researchAppOptions, terminalAppIcons, terminalAppLabels } from '../../../../components/agentApps.js';
import CopyButton from '../../../../components/CopyButton.js';
import { Panel } from '../../../../components/ConnectionRows.js';
import DesignTools from '../../../../components/DesignTools.js';
import Notice from '../../../../components/Notice.js';
import RepoPathSetting from '../../../../components/RepoPathSetting.js';
import SettingSelect from '../../../../components/SettingSelect.js';
import { Badge } from '@seferdesign/ui';

export const metadata = { title: 'Mac helper' };

export default async function MacHelperPage() {
  const [session, agentStatus, preferences, settings] = await Promise.all([getApiData('/session'), getApiData('/agent'), getApiData('/preferences'), getApiData('/settings')]);
  if (session.error) return <Notice>{session.error}</Notice>;
  const agent = agentStatus.data;
  return (
    <div className="grid max-w-3xl gap-4">
        <Panel title="Status" action={<Badge variant={agent?.online ? 'success' : 'warning'}>{agent?.online ? 'Running' : 'Not running'}</Badge>}>
          <p>{agent?.seen_at ? `Last seen ${timeAgo(agent.seen_at)}${agent.host ? ` on ${agent.host}` : ''}.` : <>Never seen. Install with <code>pm agent install</code>.</>}</p>
          {agent?.online ? null : <div><CopyButton text="pm agent install" label="Copy start command" /></div>}
          {agent?.standby ? <p>{`Standby${agent.standby.host ? ` on ${agent.standby.host}` : ''}: ${agent.standby.online ? 'ready' : `last seen ${timeAgo(agent.standby.seen_at)}`}.`}</p> : null}
        </Panel>
        <Panel title="Agents">
          <div title="pm only follows T3 Code">
            <SettingSelect name="agent_app" label="Coding agents in" value={session.data.agent_app || 't3'} options={agentAppLabels}
              icons={Object.fromEntries(agentAppOptions().map((option) => [option.value, option.icon]))} />
          </div>
          <SettingSelect name="research_app" label="Research agents in" value={session.data.research_app || 'claude'} options={researchAppLabels}
            icons={Object.fromEntries(researchAppOptions().map((option) => [option.value, option.icon]))} />
        </Panel>
        <Panel title="Design">
          {settings.error ? <Notice>{settings.error}</Notice> : <DesignTools tools={settings.data.design_tools} servers={settings.data.design_tool_servers} />}
        </Panel>
        <Panel title="Open in">
          <SettingSelect name="terminal_app" label="Terminal" endpoint="/preferences" value={preferences.data?.terminal_app || 'rex'} options={terminalAppLabels} icons={terminalAppIcons} />
          <SettingSelect name="editor_app" label="Editor" endpoint="/preferences" value={preferences.data?.editor_app || 'zed'} options={editorAppLabels} icons={editorAppIcons} />
        </Panel>
        <Panel title="Advanced">
          <RepoPathSetting value={settings.data?.pm_repo} />
        </Panel>
    </div>
  );
}
