import Link from 'next/link';
import { Bot, CalendarX2, Eye, FolderKanban, GitMerge, GitPullRequest, Hourglass, Layers, ListFilter, Mail, MessageSquare, Moon, MoonStar, TriangleAlert, UserRoundPlus, Users } from 'lucide-react';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { sourceLabels, today } from '../../lib/format.js';
import { attentionChoices, attentionFilters, filterAttention, filterWorking } from '../../lib/attention.js';
import BrandIcon from '../../components/BrandIcon.js';
import CollapsibleSection from '../../components/CollapsibleSection.js';
import DecisionMode from '../../components/DecisionMode.js';
import EmailList, { SnoozedEmails } from '../../components/EmailList.js';
import { SelectButton, SelectionBar, TaskSelection } from '../../components/BulkBar.js';
import EmailToggle from '../../components/EmailToggle.js';
import FilterBar from '../../components/FilterBar.js';
import NeedsLayout from '../../components/NeedsLayout.js';
import Notice from '../../components/Notice.js';
import Mentions from '../../components/Mentions.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import OvernightList from '../../components/OvernightList.js';
import { ColorDot, Button, FilterMenu, PageHeading } from '@seferdesign/ui';
import ReviewRequests from '../../components/ReviewRequests.js';
import TaskList from '../../components/TaskList.js';
import WrapUpList from '../../components/WrapUpList.js';

export const metadata = { title: 'Needs Me' };

// The icon of each reason in the "Why" filter, as the Apple app's section headers have them.
const reasonIcons = { overnight: <MoonStar />, agents: <Bot />, responses: <MessageSquare />, work_left: <TriangleAlert />, pull_requests: <GitPullRequest />, reviews: <Eye />, mentions: <MessageSquare />, email: <Mail />, replies: <MessageSquare />, assigned: <UserRoundPlus />, wrap_up: <GitMerge />, woke: <Moon />, follow_up: <Hourglass />, overdue: <CalendarX2 />, in_review: <Eye /> };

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
  const everyTask = sections.filter((section) => section.key !== 'wrap_up' && section.key !== 'overnight').flatMap((section) => section.items.map((item) => item.task).filter(Boolean));
  return (
    <TaskSelection tasks={everyTask} barAtPage>
      {/* The container the layout measures itself by; the selection's bar stays outside it, so it still sticks to the window. */}
      <div className="@container/needs flex flex-col gap-6">
      <NeedsLayout sections={sections} working={filterWorking(data.working, filters)} top={<>
      <PageHeading title="Needs Me">
        {data.sections.some((section) => section.key === 'follow_up') ? <Button asChild size="sm" variant="ghost"><Link href="/workflows/waiting-sweep" aria-label="Follow-ups" title="Follow-ups"><Hourglass aria-hidden="true" /></Link></Button> : null}
        <NewTaskDialog icon />
        <DecisionMode sections={data.sections} autoStart={asked?.decide !== undefined} />
      </PageHeading>
      {/* Select, the filters and the email menu are one bar, as on Tasks (SDC-281). */}
      <FilterBar action="/attention" formKey={JSON.stringify(filters)} active={filtered} start={<SelectButton />} submit={null} end={<EmailToggle accounts={preferences?.google_accounts || []} />}>
        {choices.reasons.length ? (
          <FilterMenu key={JSON.stringify(filters)}
            filters={[
              { name: 'reason', label: 'Why it needs you', icon: <ListFilter />, value: filters.reason || '',
                options: [{ value: '', label: 'Any reason', icon: <ListFilter /> }, ...withChosen(choices.reasons, filters.reason, (value) => value).map((choice) => ({ value: choice.value, label: choice.label, icon: reasonIcons[choice.value] }))] },
              { name: 'client', label: 'Client', icon: <Users />, value: filters.client || '',
                options: [{ value: '', label: 'All clients', icon: <Users /> }, ...withChosen(choices.clients, filters.client, (value) => value).map((choice) => ({ value: choice.value, label: choice.label, icon: <ColorDot color={choice.color} /> }))] },
              { name: 'project', label: 'Project', icon: <FolderKanban />, value: filters.project || '',
                options: [{ value: '', label: 'All projects', icon: <FolderKanban /> }, ...withChosen(choices.projects, filters.project, (value) => `Project ${value}`).map((choice) => ({ value: choice.value, label: choice.label, icon: <ColorDot color={choice.color} /> }))] },
              { name: 'source', label: 'Source', icon: <Layers />, value: filters.source || '',
                options: [{ value: '', label: 'All sources', icon: <Layers /> }, ...withChosen(choices.sources, filters.source, (value) => value).map((choice) => ({ value: choice.value, label: sourceLabels[choice.value] || choice.label, icon: <BrandIcon source={choice.value} /> }))] }
            ]} />
        ) : null}
      </FilterBar>
      {data.email_notice ? <p className="text-sm text-muted-foreground">Email: {data.email_notice}. <Link href="/connections/sources" className="underline underline-offset-4">Sources</Link></p> : null}
      <SnoozedEmails emails={data.email_snoozed || []} />
      </>}>
      {sections.length ? sections.map((section) => (
        <CollapsibleSection key={section.key} id={`attention.${section.key}`} title={section.title}>
          {section.key === 'overnight' ? <OvernightList section={section} /> : section.key === 'reviews' ? <ReviewRequests requests={section.items.map((item) => item.request)} /> : section.key === 'mentions' ? <Mentions mentions={section.items.map((item) => item.mention)} /> : section.key === 'email' ? <EmailList emails={section.items.map((item) => item.email)} /> : section.key === 'wrap_up' ? <WrapUpList items={section.items} /> : (
            <TaskList tasks={section.items.map((item) => item.task)} links={links} assigned needs={Object.fromEntries(section.items.filter((item) => item.task).map((item) => [item.task.id, { question: item.question ?? null, result: item.result ?? null }]))} acknowledge={section.key === 'assigned'} bareAssigner={section.key === 'assigned'} hideSnoozeEnded={section.key === 'woke'} />
          )}
        </CollapsibleSection>
      )) : filtered && data.sections.length ? (
        <p className="py-6 text-base text-muted-foreground">Nothing that needs you matches these filters. <Link href="/attention" className="underline underline-offset-4">Clear them</Link> to see all {data.count}.</p>
      ) : (
        <p className="py-6 text-xl font-semibold text-foreground">Nothing is waiting on you.</p>
      )}
      </NeedsLayout>
      </div>
      <SelectionBar />
    </TaskSelection>
  );
}
