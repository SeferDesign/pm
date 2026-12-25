'use client';

/** Dragging a task row onto a day, a group or the sidebar's Today, to plan it for then. */
import { useState } from 'react';
import { toast } from 'sonner';
import { apiFetch } from './client-api.js';
import { markActed } from '../components/useLeaving.js';
import { dayWord } from './format.js';
import { dayChange } from './task-undo.js';

export const taskType = 'application/x-pm-task';

export const dragProps = (task) => ({
  draggable: true,
  onDragStart: (event) => {
    event.dataTransfer.setData(taskType, JSON.stringify({ id: task.id, title: task.title, planned_for: task.planned_for ?? null, hold: task.hold ?? null, follow_up_on: task.follow_up_on ?? null, snoozed: Boolean(task.snoozed), snoozed_until: task.snoozed_until ?? null }));
    event.dataTransfer.effectAllowed = 'move';
  }
});

/** Props for something a task can be dropped on: `<div {...useTaskDrop(onTask)}>` (it needs `drop-target` in its class). */
export function useTaskDrop(onTask) {
  const [over, setOver] = useState(false);
  if (!onTask) return {};
  return {
    'data-over': over || undefined,
    onDragOver: (event) => {
      if (!event.dataTransfer.types.includes(taskType)) return;
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(false); },
    onDrop: (event) => {
      setOver(false);
      const data = event.dataTransfer.getData(taskType);
      if (!data) return;
      event.preventDefault();
      onTask(JSON.parse(data));
    }
  };
}

/** Plans a dropped task for a day (pm only), with Undo. `refresh` reads the page again. */
export async function planTask(task, day, refresh) {
  const change = dayChange(task, day);
  if (!change) return;
  const send = async (body) => {
    await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body });
    markActed([task.id]);
    refresh();
  };
  try {
    await send(change.body);
    toast.success(day ? `Planned for ${dayWord(day)}` : 'Plan cleared', { action: { label: 'Undo', onClick: () => send(change.back).catch((error) => toast.error('Could not undo that', { description: error.message })) } });
  } catch (error) {
    toast.error('Could not plan the task', { description: error.message });
  }
}

/** Moves every one of these tasks to a day (a waiting one by its follow-up day), with one Undo back to where each was. */
export async function moveAll(tasks, day, refresh) {
  const send = async (task, body) => {
    await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body });
    markActed([task.id]);
  };
  const moved = [];
  try {
    for (const task of tasks) {
      const change = dayChange(task, day);
      if (!change) continue;
      await send(task, change.body);
      moved.push({ task, back: change.back });
    }
  } catch (error) {
    toast.error('Could not move them all', { description: error.message });
  }
  refresh();
  if (!moved.length) return;
  const undo = async () => { for (const { task, back } of moved) await send(task, back); };
  toast.success(`Moved ${moved.length} to ${dayWord(day)}`, { action: { label: 'Undo', onClick: () => undo().then(refresh, (error) => toast.error('Could not undo that', { description: error.message })) } });
}
