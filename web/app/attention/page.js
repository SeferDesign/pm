import Link from 'next/link';
import { Hourglass } from 'lucide-react';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import AssignedToYou from '../../components/AssignedToYou.js';
import CollapsibleSection from '../../components/CollapsibleSection.js';
import DecisionMode from '../../components/DecisionMode.js';
import EmailList, { SnoozedEmails } from '../../components/EmailList.js';
import { SelectButton, SelectionBar, TaskSelection } from '../../components/BulkBar.js';
import EmailToggle from '../../components/EmailToggle.js';
import Notice from '../../components/Notice.js';
import Mentions from '../../components/Mentions.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import PageHeading from '../../components/PageHeading.js';
import ReviewRequests from '../../components/ReviewRequests.js';
import TaskList from '../../components/TaskList.js';
import WrapUpList from '../../components/WrapUpList.js';
import { Button } from '../../components/ui/button.js';

export const metadata = { title: 'Needs Me' };

// What each section says to do, under its heading.
const notes = {
  agents: 'An agent is waiting on a question or approval, or idle until you reply.',
  work_left: 'An agent stopped with files not committed or commits not pushed: that work is only in its worktree on your Mac.',
  pull_requests: 'Failing checks, changes requested, open comments or a merge conflict.',
  reviews: 'Pull requests someone asked you to review.',
  mentions: 'Someone @-mentioned you on GitHub, Linear or ClickUp.',
  email: 'In your Gmail inbox. Read from Gmail when this page loads and never saved: archive or reply here and it is done there. Snooze is only in pm, and the email stays in Gmail.',
  replies: 'You were waiting on someone, and they have answered.',
  assigned: 'Someone put these on your list.',
  wrap_up: 'Their pull request merged. Record what shipped and tell the client.',
  woke: 'You snoozed it, and its day has come.',
  follow_up: 'Waiting on someone, and the day to follow up has come.',
  overdue: 'The day it was planned for or due has passed.',
  in_review: 'In review, by you or by someone else.'
};

export default async function AttentionPage({ searchParams }) {
  const asked = await searchParams;
  const [{ data, error }, links, { data: preferences }] = await Promise.all([getApiData(`/attention${query({ today: today() })}`), getLinks(), getApiData('/preferences')]);
  if (error) return <Notice>{error}</Notice>;
  // One Select button for every task on the page (not one above each section), in a row with the email filter, as the Tasks page does.
  const everyTask = data.sections.filter((section) => section.key !== 'wrap_up').flatMap((section) => section.items.map((item) => item.task).filter(Boolean));
  return (
    <TaskSelection tasks={everyTask} barAtPage>
      <PageHeading title="Needs Me" description="What is waiting on you: agents, work they left unsaved, pull requests, reviews, mentions, email (when you include it), replies, new assignments, merged pull requests to wrap up, snoozes that ended, follow-ups, overdue tasks and tasks in review, most pressing first. A task you marked as waiting stays off this list until its follow-up day.">
        {data.sections.some((section) => section.key === 'follow_up') ? <Button asChild size="sm" variant="ghost"><Link href="/workflows/waiting-sweep"><Hourglass aria-hidden="true" /> Sweep follow-ups</Link></Button> : null}
        <NewTaskDialog />
        <DecisionMode sections={data.sections} autoStart={asked?.decide !== undefined} />
      </PageHeading>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SelectButton />
        <div className="ml-auto"><EmailToggle accounts={preferences?.google_accounts || []} /></div>
      </div>
      {data.email_notice ? <p className="text-sm text-muted-foreground">Email: {data.email_notice}. <Link href="/connections/accounts" className="underline underline-offset-4">Accounts</Link></p> : null}
      <SnoozedEmails emails={data.email_snoozed || []} />
      {data.sections.length ? data.sections.map((section) => (
        <CollapsibleSection key={section.key} id={`attention.${section.key}`} title={section.title} note={`${section.items.length} · ${notes[section.key]}`}
          titleClassName={['agents', 'pull_requests', 'overdue'].includes(section.key) ? 'text-danger' : undefined}>
          {section.key === 'reviews' ? <ReviewRequests requests={section.items.map((item) => item.request)} /> : section.key === 'mentions' ? <Mentions mentions={section.items.map((item) => item.mention)} /> : section.key === 'email' ? <EmailList emails={section.items.map((item) => item.email)} /> : section.key === 'wrap_up' ? <WrapUpList items={section.items} /> : (
            <>
              {section.key === 'assigned' ? section.items.map((item) => <AssignedToYou key={item.task.id} task={item.task} />) : null}
              <TaskList tasks={section.items.map((item) => item.task)} links={links} />
            </>
          )}
        </CollapsibleSection>
      )) : (
        <p className="text-sm text-muted-foreground">Nothing is waiting on you. See <Link href="/" className="underline underline-offset-4">Today</Link> for what is on for today.</p>
      )}
      <SelectionBar />
    </TaskSelection>
  );
}
