import Link from 'next/link';
import { getApiData } from '../../lib/api.js';
import AgentRuns from '../../components/AgentRuns.js';
import { agentAppLabels } from '../../components/agentApps.js';
import Notice from '../../components/Notice.js';
import { PageHeading, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@seferdesign/ui';
import { kindLabels, mergedText } from '../../lib/agent-runs.js';

export const metadata = { title: 'Agent Runs' };

const windows = [[30, '30 days'], [90, '90 days'], [365, 'A year']];

function RunTable({ title, rows, name }) {
  if (!rows.length) return null;
  return (
    <section className="grid gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{title.replace('By a', 'A').replace('By m', 'M').replace('By k', 'K')}</TableHead>
              <TableHead className="numeric-cell">Runs</TableHead>
              <TableHead className="numeric-cell">Merged</TableHead>
              <TableHead className="numeric-cell">Open</TableHead>
              <TableHead className="numeric-cell">Closed or none</TableHead>
              <TableHead className="numeric-cell">Failed</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{name(row)}</TableCell>
                <TableCell className="text-right tabular-nums">{row.runs}</TableCell>
                <TableCell className="text-right tabular-nums">{mergedText(row)}</TableCell>
                <TableCell className="text-right tabular-nums">{row.pr_open + row.working + row.needs_you + row.open}</TableCell>
                <TableCell className="text-right tabular-nums">{row.closed + row.no_pr}</TableCell>
                <TableCell className="text-right tabular-nums">{row.failed}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

export default async function AgentRunsPage({ searchParams }) {
  const { days: asked } = await searchParams;
  const days = windows.some(([value]) => String(value) === asked) ? Number(asked) : 90;
  const { data, error } = await getApiData(`/agent-runs?days=${days}`);
  if (error) return <Notice>{error}</Notice>;
  // The range is hidden only when no range has a run.
  const none = data.runs === 0 && (days === 365 ? true : (await getApiData('/agent-runs?days=365')).data?.runs === 0);
  return (
    <>
      <PageHeading title={<span title="Only T3 Code runs are followed">Agent Runs</span>}>
        {none ? null : <div className="flex gap-1 text-sm">
          {windows.map(([value, label]) => (
            <Link key={value} href={`/agents?days=${value}`} className={value === days ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}>{label}</Link>
          ))}
        </div>}
      </PageHeading>
      {data.runs === 0 ? (
        <p className="text-sm text-muted-foreground">No agent runs</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {data.runs} {data.runs === 1 ? 'run' : 'runs'}, {data.merged} ended in a merged pull request{data.followed ? ` (${Math.round((data.merged / data.followed) * 100)}% of the ${data.followed} that were followed)` : ''}.
          </p>
          <RunTable title="By app" rows={data.by_app} name={(row) => agentAppLabels[row.app] || row.app} />
          <RunTable title="By model" rows={data.by_model} name={(row) => `${agentAppLabels[row.app] || row.app}, ${row.model || 'default model'}`} />
          <RunTable title="By kind" rows={data.by_kind} name={(row) => kindLabels[row.kind] || row.kind} />
          <section className="grid gap-2">
            <h2 className="text-lg font-semibold">Latest</h2>
            <AgentRuns runs={data.recent} showTask />
          </section>
        </>
      )}
    </>
  );
}
