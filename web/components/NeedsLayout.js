'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bot, CalendarX2, Eye, GitMerge, GitPullRequest, Hourglass, Mail, MessageSquare, Moon, TriangleAlert, UserRoundPlus } from 'lucide-react';
import { ColorDot } from '@seferdesign/ui';
import { shortAgo } from '../lib/agent-runs.js';
import { decisionQueue } from '../lib/decision.js';
import { clientColor } from '../lib/format.js';
import { keyAfter, needsRow, selectedItem, steppedKey } from '../lib/needs.js';
import { useListSelection } from './BulkBar.js';
import { DecisionCard } from './DecisionMode.js';
import WrapUpList from './WrapUpList.js';

/** The width of the page's content, in pixels, from which the list and the card sit side by side. */
const WIDE = 900;

const sectionIcons = { agents: Bot, responses: MessageSquare, work_left: TriangleAlert, pull_requests: GitPullRequest, reviews: Eye, mentions: MessageSquare, email: Mail, replies: MessageSquare, assigned: UserRoundPlus, wrap_up: GitMerge, woke: Moon, follow_up: Hourglass, overdue: CalendarX2, in_review: Eye };

const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

function Row({ item, selected, onSelect, box = null, onPick = null }) {
  const Icon = sectionIcons[item.section] || Eye;
  const { title, client, ref, at } = needsRow(item);
  // The time is the browser's: the server's would differ by the moment the page took.
  const [ago, setAgo] = useState('');
  useEffect(() => { setAgo(at ? shortAgo(at) : ''); }, [at]);
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 ${selected ? 'border-border bg-card shadow-xs' : 'border-transparent hover:bg-muted/60'}`}>
      {box ? <span className="pt-0.5">{box}</span> : null}
      <button type="button" data-list-row data-task-id={item.task?.id} data-needs-key={item.key} aria-current={selected || undefined} className="flex min-w-0 flex-1 items-start gap-2 text-left"
        // Return selects here: the app's list keys would take it for opening a row.
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onSelect(item.key); } }}
        onClick={(event) => {
          if (onPick && item.task && (event.shiftKey || event.metaKey || event.ctrlKey)) { event.preventDefault(); onPick(item.task.id, event.shiftKey); } else onSelect(item.key);
        }}>
        <Icon className={`mt-0.5 size-4 shrink-0 ${selected ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden="true" />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{title}</span>
          {ref ? (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {client ? <ColorDot color={clientColor(client)} /> : null}<span className="truncate">{ref}</span>
            </span>
          ) : null}
        </span>
        {ago ? <span className="shrink-0 text-xs text-muted-foreground">{ago}</span> : null}
      </button>
    </div>
  );
}

/** The list beside the card: the same items, grouped by why they are there, with Select's boxes and wrap-up's bar. */
function NeedsList({ sections, selected, onSelect }) {
  const items = decisionQueue(sections);
  const { lead, pick } = useListSelection([]);
  return sections.map((section) => {
    const own = items.filter((item) => item.section === section.key);
    if (!own.length) return null;
    const row = (item, box) => <Row key={item.key} item={item} selected={item.key === selected} onSelect={onSelect} box={box} onPick={pick} />;
    return (
      <section key={section.key} aria-labelledby={`needs-${section.key}`} className="grid gap-1">
        <h2 id={`needs-${section.key}`} className="px-3 text-sm font-medium text-muted-foreground">{section.title}</h2>
        {section.key === 'wrap_up'
          ? <div><WrapUpList items={section.items} row={(entry, box) => row(own.find((item) => item.task.id === entry.task.id) ?? { ...entry, section: section.key }, box)} /></div>
          : own.map((item) => row(item, item.task ? lead(item.task) : null))}
      </section>
    );
  });
}

/**
 * Needs Me, wide: the list at the left (under `top`, the filters and notices) and the selected item's card beside it, the one Decide shows.
 * Deciding it selects the next; ↑ and ↓ move through the list. Narrower than that, or with nothing listed, it is `top` and `children`
 * (the lists) as they are.
 */
export default function NeedsLayout({ sections, top, children }) {
  const router = useRouter();
  const box = useRef(null);
  // Null until measured: the server cannot know the width, so it draws the narrow page, unseen where there is room for the wide one.
  const [wide, setWide] = useState(null);
  useBrowserLayoutEffect(() => {
    const element = box.current;
    const measure = () => setWide(element.getBoundingClientRect().width >= WIDE);
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);

  const items = decisionQueue(sections);
  const [chosen, setChosen] = useState(null);
  const place = useRef(0);
  const current = selectedItem(items, chosen, place.current);
  const key = current?.key ?? null;
  const latest = useRef({ items, key });
  latest.current = { items, key };
  useEffect(() => {
    const at = latest.current.items.findIndex((item) => item.key === key);
    if (at >= 0) place.current = at;
    if (key !== chosen) setChosen(key);
  }, [key, chosen]);

  // ↑ and ↓ from the page or a row (before the app's own list keys, which only move focus).
  useEffect(() => {
    if (!wide) return undefined;
    const onKey = (event) => {
      if (!['ArrowUp', 'ArrowDown'].includes(event.key) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (target !== document.body && target.id !== 'content' && !target.matches?.('[data-needs-key]')) return;
      const next = steppedKey(latest.current.items, latest.current.key, event.key === 'ArrowDown' ? 1 : -1);
      if (!next) return;
      event.preventDefault();
      event.stopPropagation();
      setChosen(next);
      const row = box.current.querySelector(`[data-needs-key="${CSS.escape(next)}"]`);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [wide]);

  // An answer can arrive after you have moved on: only the item still selected hands the selection on.
  const decidedItem = (done) => {
    if (latest.current.key === done) setChosen(keyAfter(latest.current.items, done));
    router.refresh();
  };

  return (
    <div ref={box}>
      {wide && current ? (
        <div className="grid grid-cols-[21.25rem_minmax(0,1fr)] items-start gap-6">
          <div className="grid min-w-0 content-start gap-4">
            {top}
            <NeedsList sections={sections} selected={key} onSelect={setChosen} />
          </div>
          <div role="region" aria-label="Selected item" className="sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto border-l border-border py-1 pl-6">
            <div key={`${current.key}-${current.task?.updated_at ?? ''}`} className="mx-auto w-full max-w-[45rem]" aria-live="polite">
              <DecisionCard item={current} onDecided={() => decidedItem(current.key)} />
            </div>
          </div>
        </div>
      ) : (
        <div className={`flex flex-col gap-6 ${wide === null && items.length ? '@min-[900px]/needs:invisible' : ''}`}>
          {top}
          {children}
        </div>
      )}
    </div>
  );
}
