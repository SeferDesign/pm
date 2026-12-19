import Link from 'next/link';
import { Bot, CalendarX2, Eye, FolderKanban, GitMerge, GitPullRequest, Hourglass, Layers, ListFilter, Mail, MessageSquare, Moon, TriangleAlert, UserRoundPlus, Users } from 'lucide-react';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { sourceLabels, today } from '../../lib/format.js';
import { attentionChoices, attentionFilters, filterAttention } from '../../lib/attention.js';
import AssignedToYou from '../../components/AssignedToYou.js';
import BrandIcon from '../../components/BrandIcon.js';
import CollapsibleSection from '../../components/CollapsibleSection.js';
import DecisionMode from '../../components/DecisionMode.js';
import EmailList, { SnoozedEmails } from '../../components/EmailList.js';
import { SelectButton, SelectionBar, TaskSelection } from '../../components/BulkBar.js';
import EmailToggle from '../../components/EmailToggle.js';
import FilterSelect from '../../components/FilterSelect.js';
import Notice from '../../components/Notice.js';
import Mentions from '../../components/Mentions.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import PageHeading from '../../components/PageHeading.js';
import { ColorDot } from '../../components/RichSelect.js';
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

// The icon of each reason in the "Why" filter, as the Apple app's section headers have them.
const reasonIcons = { agents: <Bot />, work_left: <TriangleAlert />, pull_requests: <GitPullRequest />, reviews: <Eye />, mentions: <MessageSquare />, email: <Mail />, replies: <MessageSquare />, assigned: <UserRoundPlus />, wrap_up: <GitMerge />, woke: <Moon />, follow_up: <Hourglass />, overdue: <CalendarX2 />, in_review: <Eye /> };

/** A filter's choices, with the one in the address kept even when nothing on the page matches it any more. */
const withChosen = (choices, chosen, label) => (chosen && !choices.some((choice) => choice.value === chosen) ? [...choices, { value: chosen, label: label(chosen), count: 0 }] : choices);

export default async function AttentionPage({ searchParams }) {
  const asked = await searchParams;
  const [{ data, error }, links, { data: preferences }] = await Promise.all([getApiData(`/attention${query({ today: today() })}`), getLinks(), getApiData('/preferences')]);
  if (error) return <Notice>{error}</Notice>;
  // The filters (SDC-281) narrow what is listed; the sidebar's count and the choices they offer stay those of everything that needs you.
  const filters = attentionFilters(asked);
  const filtered = Object.keys(filters).length > 0;
  const choices = attentionChoices(data.sections);
  const sections = filterAttention(data.sections, filters);
  // One Select button for every task on the page (not one above each section), in a row with the email filter, as the Tasks page does.
  const everyTask = sections.filter((section) => section.key !== 'wrap_up').flatMap((section) => section.items.map((item) => item.task).filter(Boolean));
  return (
    <TaskSelection tasks={everyTask} barAtPage>
      <PageHeading title="Needs Me">
        {data.sections.some((section) => section.key === 'follow_up') ? <Button asChild size="sm" variant="ghost"><Link href="/workflows/waiting-sweep"><Hourglass aria-hidden="true" /> Sweep follow-ups</Link></Button> : null}
        <NewTaskDialog />
        <DecisionMode sections={data.sections} autoStart={asked?.decide !== undefined} />
      </PageHeading>
      {/* Select is at the left and the filters after it, as on Tasks; the email menu is the last of them. */}
      <form key={JSON.stringify(filters)} className="filter-row" action="/attention">
        <SelectButton />
        {choices.reasons.length ? (
          <>
            <FilterSelect name="reason" compactValue="" defaultValue={filters.reason || ''} className="w-[calc(50%-0.5rem)] sm:w-56" aria-label="Why it needs you"
              options={[{ value: '', label: 'Any reason', icon: <ListFilter /> }, ...withChosen(choices.reasons, filters.reason, (value) => value).map((choice) => ({ value: choice.value, label: choice.label, description: String(choice.count), icon: reasonIcons[choice.value] }))]} />
            <FilterSelect name="client" compactValue="" defaultValue={filters.client || ''} className="w-[calc(50%-0.5rem)] sm:w-48" aria-label="Client"
              options={[{ value: '', label: 'All clients', icon: <Users /> }, ...withChosen(choices.clients, filters.client, (value) => value).map((choice) => ({ value: choice.value, label: choice.label, description: String(choice.count), icon: <ColorDot color={choice.color} /> }))]} />
            <FilterSelect name="project" compactValue="" defaultValue={filters.project || ''} className="w-[calc(50%-0.5rem)] sm:w-48" aria-label="Project"
              options={[{ value: '', label: 'All projects', icon: <FolderKanban /> }, ...withChosen(choices.projects, filters.project, (value) => `Project ${value}`).map((choice) => ({ value: choice.value, label: choice.label, description: String(choice.count), icon: <ColorDot color={choice.color} /> }))]} />
            <FilterSelect name="source" compactValue="" defaultValue={filters.source || ''} className="w-[calc(50%-0.5rem)] sm:w-40" aria-label="Source"
              options={[{ value: '', label: 'All sources', icon: <Layers /> }, ...withChosen(choices.sources, filters.source, (value) => value).map((choice) => ({ value: choice.value, label: sourceLabels[choice.value] || choice.label, description: String(choice.count), icon: <BrandIcon source={choice.value} /> }))]} />
            <Button type="submit" variant="outline" size="sm">Filter</Button>
            {filtered ? <Link href="/attention" className="text-sm text-muted-foreground hover:underline">Clear</Link> : null}
          </>
        ) : null}
        <div className="ml-auto"><EmailToggle accounts={preferences?.google_accounts || []} /></div>
      </form>
      {data.email_notice ? <p className="text-sm text-muted-foreground">Email: {data.email_notice}. <Link href="/connections/accounts" className="underline underline-offset-4">Accounts</Link></p> : null}
      <SnoozedEmails emails={data.email_snoozed || []} />
      {sections.length ? sections.map((section) => (
        <CollapsibleSection key={section.key} id={`attention.${section.key}`} title={section.title} note={`${section.items.length} · ${notes[section.key]}`}
          titleClassName={['agents', 'pull_requests', 'overdue'].includes(section.key) ? 'text-danger' : undefined}>
          {section.key === 'reviews' ? <ReviewRequests requests={section.items.map((item) => item.request)} /> : section.key === 'mentions' ? <Mentions mentions={section.items.map((item) => item.mention)} /> : section.key === 'email' ? <EmailList emails={section.items.map((item) => item.email)} /> : section.key === 'wrap_up' ? <WrapUpList items={section.items} /> : (
            <>
              {section.key === 'assigned' ? section.items.map((item) => <AssignedToYou key={item.task.id} task={item.task} />) : null}
              <TaskList tasks={section.items.map((item) => item.task)} links={links} />
            </>
          )}
        </CollapsibleSection>
      )) : filtered && data.sections.length ? (
        <p className="py-6 text-base text-muted-foreground">Nothing that needs you matches these filters. <Link href="/attention" className="underline underline-offset-4">Clear them</Link> to see all {data.count}.</p>
      ) : (
        <p className="py-6 text-xl font-semibold text-foreground">Nothing is waiting on you. <span className="text-base font-normal text-muted-foreground">See <Link href="/" className="underline underline-offset-4">Today</Link> for what is on for today.</span></p>
      )}
      <SelectionBar />
    </TaskSelection>
  );
}
