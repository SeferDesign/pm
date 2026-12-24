import { Bot } from 'lucide-react';
import { getApiData } from '../../../lib/api.js';
import { plural, sourceLabels, timeAgo } from '../../../lib/format.js';
import { sourceSetup, sourceStatus } from '../../../lib/sources.js';
import BrandIcon from '../../../components/BrandIcon.js';
import { ConnectionList, ConnectionRow } from '../../../components/ConnectionRows.js';
import Notice from '../../../components/Notice.js';
import SyncButton from '../../../components/SyncButton.js';
import { Badge, PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Sources' };

export default async function SourcesPage() {
  const [session, sync, agentStatus] = await Promise.all([getApiData('/session'), getApiData('/sync'), getApiData('/agent')]);
  if (session.error) return <Notice>{session.error}</Notice>;
  const runs = Object.fromEntries((sync.data || []).map((run) => [run.source, run]));
  const agent = agentStatus.data;
  return (
    <>
      <PageHeading title="Sources"><SyncButton label="Sync all" /></PageHeading>
      <ConnectionList label="Sources">
        {Object.keys(sourceSetup).map((source) => {
          const run = runs[source];
          const { variant, text } = sourceStatus(session.data.sources[source], run);
          return (
            <ConnectionRow key={source} href={`/connections/sources/${source}`} mark={<BrandIcon source={source} className="size-6" />}
              title={sourceLabels[source]}
              detail={run ? `Synced ${timeAgo(run.finished_at)} · ${plural(run.item_count ?? 0, 'task')}` : 'Not synced yet'}
              status={<Badge variant={variant}>{text}</Badge>} />
          );
        })}
        <ConnectionRow href="/connections/sources/agent" mark={<Bot className="size-6" aria-hidden="true" />} title="pm agent"
          detail={[agent?.seen_at ? `Last seen ${timeAgo(agent.seen_at)}${agent.host ? ` on ${agent.host}` : ''}` : 'Never seen', agent?.standby?.online ? `standby on ${agent.standby.host}` : null].filter(Boolean).join(' · ')}
          status={<Badge variant={agent?.online ? 'success' : 'warning'}>{agent?.online ? 'Running' : 'Not running'}</Badge>} />
      </ConnectionList>
    </>
  );
}
