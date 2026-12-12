import Link from 'next/link';
import { getApiData } from '../../lib/api.js';
import AgentRuns from '../../components/AgentRuns.js';
import { agentAppLabels } from '../../components/agentApps.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import { kindLabels, mergedText } from '../../lib/agent-runs.js';

export const metadata = { title: 'Agent runs' };

const windows = [[30, '30 days'], [90, '90 days'], [365, 'A year']];

function Table({ title, rows, name }) {
  if (!rows.length) return null;
  return (
    <section className="grid gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 pr-4 font-normal">{title.replace('By a', 'A').replace('By m', 'M').replace('By k', 'K')}</th>
              <th className="py-1 pr-4 text-right font-normal">Runs</th>
              <th className="py-1 pr-4 text-right font-normal">Merged</th>
              <th className="py-1 pr-4 text-right font-normal">Open</th>
              <th className="py-1 pr-4 text-right font-normal">Closed or none</th>
              <th className="py-1 text-right font-normal">Failed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-border">
                <td className="py-1.5 pr-4">{name(row)}</td>
                <td className="py-1.5 pr-4 text-right tabular-nums">{row.runs}</td>
                <td className="py-1.5 pr-4 text-right tabular-nums">{mergedText(row)}</td>
                <td className="py-1.5 pr-4 text-right tabular-nums">{row.pr_open + row.working + row.needs_you + row.open}</td>
                <td className="py-1.5 pr-4 text-right tabular-nums">{row.closed + row.no_pr}</td>
                <td className="py-1.5 text-right tabular-nums">{row.failed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default async function AgentRunsPage({ searchParams }) {
  const { days: asked } = await searchParams;
  const days = windows.some(([value]) => String(value) === asked) ? Number(asked) : 90;
  const { data, error } = await getApiData(`/agent-runs?days=${days}`);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Agent runs" description="What was tried with an agent, and how it ended. Only T3 Code threads are followed after they start, so runs in other apps count as not followed.">
        <div className="flex gap-1 text-sm">
          {windows.map(([value, label]) => (
            <Link key={value} href={`/agents?days=${value}`} className={value === days ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}>{label}</Link>
          ))}
        </div>
      </PageHeading>
      {data.runs === 0 ? (
        <p className="text-sm text-muted-foreground">No agent has been started in this time. Start one from a task.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {data.runs} {data.runs === 1 ? 'run' : 'runs'}, {data.merged} ended in a merged pull request{data.followed ? ` (${Math.round((data.merged / data.followed) * 100)}% of the ${data.followed} that were followed)` : ''}.
          </p>
          <Table title="By app" rows={data.by_app} name={(row) => agentAppLabels[row.app] || row.app} />
          <Table title="By model" rows={data.by_model} name={(row) => `${agentAppLabels[row.app] || row.app} · ${row.model || 'default model'}`} />
          <Table title="By kind" rows={data.by_kind} name={(row) => kindLabels[row.kind] || row.kind} />
          <section className="grid gap-2">
            <h2 className="text-lg font-semibold">Latest</h2>
            <AgentRuns runs={data.recent} showTask />
          </section>
        </>
      )}
    </>
  );
}
