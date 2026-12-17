'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/client-api.js';
import { destinationKey as keyOf } from '../../lib/destinations.js';

/**
 * Where proposed tasks are made: one project and place for all of them (`projectId`, `destination`), and a project and place of their
 * own for the rows that say "Somewhere else" (`task.custom`, `task.projectId`, `task.destination`). Places are read per project from
 * `/projects/:id/destinations`. `projects` are the ones tasks can be made in; `preferredProjectId` is the one chosen to start with.
 * `onProblem(message)` hears what could not be read. `placeOf(task)` is `{ projectId, list, chosen, ready }`: `list` is null while loading.
 */
export function useTaskPlaces({ enabled, projects, preferredProjectId, tasks, onProblem }) {
  const [projectId, setProjectId] = useState('');
  const [destinations, setDestinations] = useState(null);
  const [destination, setDestination] = useState('');
  const [otherPlaces, setOtherPlaces] = useState({});

  useEffect(() => {
    setProjectId(String(projects.find((item) => item.id === preferredProjectId)?.id ?? ''));
  }, [projects, preferredProjectId]);

  useEffect(() => {
    setDestinations(null);
    setDestination('');
    if (!enabled || !projectId) return undefined;
    let live = true;
    apiFetch(`/projects/${projectId}/destinations`).then((found) => {
      if (!live) return;
      setDestinations(found.destinations);
      setDestination(found.destinations[0] ? keyOf(found.destinations[0]) : '');
      if (found.problems?.length && !found.destinations.length) onProblem?.(found.problems[0]);
    }).catch((failure) => live && onProblem?.(failure.message));
    return () => { live = false; };
  }, [enabled, projectId, onProblem]);

  const chosenDestination = destinations?.find((item) => keyOf(item) === destination) || null;
  // Where a task goes: its own project and place when it has them, else the ones chosen at the top.
  const placeOf = (task) => {
    if (!task.custom) return { projectId, list: destinations, chosen: chosenDestination, ready: Boolean(projectId) && (destinations === null || Boolean(destination)) };
    const list = otherPlaces[task.projectId] ?? null;
    const chosen = list?.find((item) => keyOf(item) === task.destination) || list?.[0] || null;
    return { projectId: task.projectId, list, chosen, ready: Boolean(task.projectId) && Boolean(chosen) };
  };

  const otherProjects = [...new Set(tasks.filter((task) => task.keep && task.custom && task.projectId).map((task) => task.projectId))].filter((id) => !(id in otherPlaces)).join(',');
  useEffect(() => {
    if (!enabled || !otherProjects) return undefined;
    let live = true;
    for (const id of otherProjects.split(',')) {
      apiFetch(`/projects/${id}/destinations`).then((found) => {
        if (!live) return;
        setOtherPlaces((places) => ({ ...places, [id]: found.destinations }));
        if (found.problems?.length && !found.destinations.length) onProblem?.(found.problems[0]);
      }).catch((failure) => { if (live) { setOtherPlaces((places) => ({ ...places, [id]: [] })); onProblem?.(failure.message); } });
    }
    return () => { live = false; };
  }, [enabled, otherProjects, onProblem]);

  return { projectId, setProjectId, destinations, destination, setDestination, chosenDestination, placeOf };
}
