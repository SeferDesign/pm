import { getApiData } from '../../lib/api.js';
import { sourceLabels, timeAgo } from '../../lib/format.js';
import BrandIcon from '../../components/BrandIcon.js';
import { ClientPill, ProjectPill } from '../../components/EntityPills.js';
import MarkChangesSeen from '../../components/MarkChangesSeen.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';

export const metadata = { title: 'Changes' };

const verbs = {
  new: 'New on your list', started: 'Started', finished: 'Finished', reopened: 'Reopened',
  cleared: 'Left your list', status: 'Status changed'
};

export default async function ChangesPage() {
  const { data, error } = await getApiData('/changes?limit=200');
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Changes" description="What changed at GitHub, ClickUp, Linear and Jira between syncs. Tasks that left your list were closed there, or are no longer assigned to you." />
      <MarkChangesSeen unseen={data.unseen} />
      {data.events.length ? (
        <ul className="task-list">
          {data.events.map((event) => (
            <li key={event.id} className="task-row">
              <BrandIcon source={event.source} className="size-4" />
              <div className="min-w-0 flex-1">
                <span className={`task-title ${event.unseen ? '' : 'font-normal text-muted-foreground'}`}>{event.title}</span>
                <div className="task-meta">
                  <span>{verbs[event.kind] || event.kind}{event.detail && event.kind !== 'new' ? `: ${event.detail}` : ''}</span>
                  {event.client_slug ? <ClientPill slug={event.client_slug} name={event.client_name} color={event.client_color} /> : null}
                  {event.project_name ? <ProjectPill id={event.project_id} name={event.project_name} /> : null}
                  <span>{sourceLabels[event.source]}</span>
                </div>
              </div>
              <div className="task-meta shrink-0 sm:ml-auto">{event.unseen ? <span className="font-medium text-foreground">new</span> : null}<span>{timeAgo(event.created_at)}</span></div>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Nothing has changed yet. pm notes changes from the next sync on.</p>}
    </>
  );
}
