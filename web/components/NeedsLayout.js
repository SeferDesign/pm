'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ColorDot } from '@seferdesign/ui';
import { decisionQueue } from '../lib/decision.js';
import { clientColor, shortDay } from '../lib/format.js';
import { keyAfter, needsGroups, needsLine, needsOrder, selectedItem, steppedKey } from '../lib/needs.js';
import { useListSelection } from './BulkBar.js';
import { DecisionCard } from './DecisionMode.js';
import WrapUpList from './WrapUpList.js';
import WorkingList from './WorkingList.js';

/** The width of the page's content, in pixels, from which the list and the card sit side by side. */
const WIDE = 900;

const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

function Row({ item, selected, onSelect, box = null, onPick = null }) {
  const { title, detail, danger } = needsLine(item);
  // The project on the left, why it is here on the right. Late is said by the group, so only its day.
  const project = item.task?.project_name || null;
  const late = item.section === 'overdue' && item.task?.due_date ? shortDay(item.task.due_date) : null;
  const reason = late ?? (item.question?.title ? 'Agent asked' : detail === project ? null : detail);
  return (
    <div className={`flex items-start gap-2.5 rounded-lg px-3 ${selected ? 'bg-selected' : 'hover:bg-hover'}`}>
      {box ?? <span className="flex h-9 items-center"><ColorDot color={item.task ? clientColor(item.task) : undefined} className="size-2" /></span>}
      <button type="button" data-list-row data-task-id={item.task?.id} data-needs-key={item.key} aria-current={selected || undefined} className="grid min-h-13 min-w-0 flex-1 content-center text-left"
        // Return selects a row that is not selected yet: the app's list keys would take it for opening it. On the selected one it takes the card's first choice.
        onKeyDown={(event) => { if (event.key === 'Enter' && !selected) { event.preventDefault(); onSelect(item.key); } }}
        onClick={(event) => {
          if (onPick && item.task && (event.shiftKey || event.metaKey || event.ctrlKey)) { event.preventDefault(); onPick(item.task.id, event.shiftKey); } else onSelect(item.key);
        }}>
        <span className="truncate text-sm">{title}</span>
        {project || reason ? (
          <span className="flex min-w-0 gap-3 text-xs text-muted-foreground">
            {project ? <span className="truncate">{project}</span> : null}
            {reason ? <span className={`ml-auto shrink-0 ${danger ? 'text-danger' : ''}`}>{reason}</span> : null}
          </span>
        ) : null}
      </button>
    </div>
  );
}

/** The list beside the card: everything that is your move, grouped by what it asks (`needsGroups`), but Wrap up with its bar in its own; then what the AI is working on. */
function NeedsList({ sections, working, selected, onSelect }) {
  const items = decisionQueue(sections);
  const { lead, pick } = useListSelection([]);
  const row = (item, box) => <Row key={item.key} item={item} selected={item.key === selected} onSelect={onSelect} box={box} onPick={pick} />;
  const yours = items.filter((item) => item.section !== 'wrap_up');
  const wrapping = sections.find((section) => section.key === 'wrap_up');
  return (
    <>
      {needsGroups(yours).map((group) => (
        <section key={group.key} aria-labelledby={`needs-${group.key}`} className="grid gap-0.5">
          <h2 id={`needs-${group.key}`} className="px-3 pb-1 text-[0.78125rem] font-semibold text-muted-foreground">{group.title}</h2>
          {group.items.map((item) => row(item, item.task ? lead(item.task) : null))}
        </section>
      ))}
      {wrapping ? (
        <section aria-labelledby="needs-wrap_up" className="grid gap-0.5">
          <h2 id="needs-wrap_up" className="px-3 pb-1 text-[0.78125rem] font-semibold text-muted-foreground">{wrapping.title}</h2>
          <div><WrapUpList items={wrapping.items} row={(entry, box) => row(items.find((item) => item.task?.id === entry.task.id) ?? { ...entry, section: 'wrap_up' }, box)} /></div>
        </section>
      ) : null}
      <WorkingList working={working} />
    </>
  );
}

/**
 * Needs Me, wide: the list at the left (under `top`, the filters and notices) and the selected item's card beside it, the one Decide shows.
 * Deciding it selects the next; ↑ and ↓ move through the list. Narrower than that, or with nothing listed, it is `top` and `children`
 * (the lists) as they are.
 */
export default function NeedsLayout({ sections, working = [], top, children }) {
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

  const items = needsOrder(decisionQueue(sections));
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

  // The card's keys: Return takes the filled choice, 2 to 9 the others, R starts a reply. Only from the page or the selected row.
  useEffect(() => {
    if (!wide) return undefined;
    const onKey = (event) => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      const onRow = target.matches?.('[data-needs-key][aria-current]');
      if (target !== document.body && target.id !== 'content' && !onRow) return;
      const pane = box.current.querySelector('[data-needs-pane]');
      if (event.key === 'r') {
        const reply = pane?.querySelector('[data-reply]');
        if (!reply) return;
        event.preventDefault();
        reply.focus();
        return;
      }
      const choice = (event.key === 'Enter' || /^[2-9]$/.test(event.key)) && pane?.querySelector(`[data-key="${event.key}"]`);
      if (!choice) return;
      event.preventDefault();
      choice.click();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wide]);

  // An answer can arrive after you have moved on: only the item still selected hands the selection on.
  const decidedItem = (done) => {
    if (latest.current.key === done) setChosen(keyAfter(latest.current.items, done));
    router.refresh();
  };

  return (
    <div ref={box}>
      {wide && current ? (
        <div className="grid min-h-[calc(100dvh-4rem)] grid-cols-[23.75rem_minmax(0,1fr)] gap-6">
          <div className="flex min-w-0 flex-col gap-4 border-r border-divider pr-4">
            {top}
            <NeedsList sections={sections} working={working} selected={key} onSelect={setChosen} />
          </div>
          <div role="region" aria-label="Selected item" className="min-w-0">
            <div key={`${current.key}-${current.task?.updated_at ?? ''}`} data-needs-pane className="sticky top-4 flex max-h-[calc(100dvh-2rem)] flex-col gap-6 overflow-y-auto px-4 pb-1" aria-live="polite">
              <div className="flex items-center justify-end gap-4 text-sm text-muted-foreground">
                {current.task ? <Link href={`/tasks/${current.task.id}`} className="hover:text-foreground">Open task</Link> : null}
                <span className="tabular-nums">{items.findIndex((item) => item.key === current.key) + 1} of {items.length}</span>
              </div>
              <div className="mx-auto w-full max-w-[37rem]">
                <DecisionCard item={current} pane onDecided={() => decidedItem(current.key)} />
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className={`flex flex-col gap-6 ${wide === null && items.length ? '@min-[900px]/needs:invisible' : ''}`}>
          {top}
          {children}
          <WorkingList working={working} />
        </div>
      )}
    </div>
  );
}
