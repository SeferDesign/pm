import { getApiData } from '../lib/api.js';
import { dayIn, meetingTime, rhythmText, shortDay } from '../lib/format.js';
import { periodNames } from '../lib/retainer.js';
import { Fact, Facts, ProgressBar } from '@seferdesign/ui';
import { DraftUpdate } from './ClientActions.js';

const hours = (minutes) => Math.round(minutes / 6) / 10;

/** What a client's page leads with: the retainer's hours, the next meeting and when they last heard from you. */
export default async function ClientFacts({ client }) {
  const ref = encodeURIComponent(client.slug);
  const [retainer, next] = await Promise.all([client.retainer_hours ? getApiData(`/clients/${ref}/retainer`) : null, getApiData(`/clients/${ref}/next`)]);
  const data = retainer && !retainer.error && retainer.data?.available ? retainer.data : null;
  const meeting = next.error ? null : next.data?.next_meeting;
  const period = periodNames[client.retainer_period] || 'month';
  const month = data && period === 'month' ? new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(`${data.period_start}T12:00:00Z`)) : null;
  return (
    <Facts className="px-3">
      {data ? (
        <Fact data-testid="retainer" label={month ? `Retainer in ${month}` : `Retainer this ${period}`} value={`${hours(data.used_minutes)} of ${hours(data.retainer_minutes)} hours`}>
          <ProgressBar value={data.percent / 100} tone={data.over ? 'danger' : 'primary'} size="lg" label="Retainer used"
            valueText={`${data.percent}% of the retainer used, ${data.elapsed_percent}% of the ${period} gone`} marker={data.elapsed_percent / 100} />
        </Fact>
      ) : null}
      {meeting ? (
        <Fact label="Next meeting" value={meeting.title}>
          <span suppressHydrationWarning>{meetingTime(meeting.start)}</span>
          {meeting.url ? <a href={meeting.url} target="_blank" rel="noreferrer" className="ml-3 font-semibold text-primary hover:underline">Join</a> : null}
        </Fact>
      ) : null}
      <Fact label="Last update sent" value={client.update_sent_at ? shortDay(dayIn(new Date(client.update_sent_at))) : 'Never'}>
        <DraftUpdate client={client} />
      </Fact>
      {client.rhythm?.length ? <Fact label="Planned" value={rhythmText(client.rhythm)} /> : null}
    </Facts>
  );
}
