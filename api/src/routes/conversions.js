// Moving a project's Linear tasks into pm (SDC-288): the dry run, the conversion and its undo. See convert-linear.js.
import { convertProject, planConversion, undoProjectConversion } from '../convert-linear.js';
import { copyConversionContent } from '../convert-linear-content.js';
import { moveIssuesToPmState } from '../convert-linear-state.js';
import { fail } from './inputs.js';

/** A conversion as the apps show it: what it did, not every row it touched. */
export const conversionView = (conversion) => conversion && {
  id: conversion.id, project_id: conversion.project_id, status: conversion.status, summary: conversion.summary,
  tasks: conversion.items.length, relinked: conversion.relinks.length, created_at: conversion.created_at, undone_at: conversion.undone_at,
  content: contentOf(conversion), linear: linearOf(conversion), restore_failed: conversion.restore_failed
};

/** How far the telling of Linear has come: issues moved, left as they were (already closed), failed, and not yet reached. */
export function linearOf(conversion) {
  const results = conversion.items.map((item) => conversion.follow_up?.[item.task_id]?.linear?.state ?? null);
  return { moved: results.filter((result) => result === 'moved').length, skipped: results.filter((result) => result === 'skipped').length, failed: results.filter((result) => result === 'failed').length, pending: results.filter((result) => !result).length };
}

/** How far the copying of comments and pictures has come: tasks done, with something left behind, and not yet reached. */
export function contentOf(conversion) {
  const results = conversion.items.map((item) => conversion.follow_up?.[item.task_id]?.content ?? null);
  return { done: results.filter((result) => result === 'done').length, problems: results.filter((result) => result === 'partial' || result === 'failed').length, pending: results.filter((result) => !result).length };
}

export function conversionRoutes({ credentialsNow, fetch, findProject, images, publicApiUrl, store, v1 }) {
  // The dry run: what would move, the numbers Linear used, and anything that stops it. Nothing changes.
  v1.get('/projects/:ref/convert-linear', async (req, res) => {
    const project = await findProject(req.params.ref);
    res.json(await planConversion(store, project, { credentials: await credentialsNow(), fetch }));
  });
  // Makes it so. `confirm: true` says a person read the dry run.
  v1.post('/projects/:ref/convert-linear', async (req, res) => {
    const project = await findProject(req.params.ref);
    if (req.body?.confirm !== true) fail(400, 'Read the dry run first, then send confirm: true');
    const conversion = await convertProject(store, project, { credentials: await credentialsNow(), fetch });
    res.status(201).json(conversionView(conversion));
  });
  v1.post('/projects/:ref/convert-linear/undo', async (req, res) => {
    const project = await findProject(req.params.ref);
    res.json(conversionView(await undoProjectConversion(store, project, { credentials: await credentialsNow(), fetch })));
  });
  // Copies each converted task's comments and pictures from Linear, a few tasks at a time: send it again with `after` set to the answer's `last` until `remaining` is 0. `retry: true`
  // takes up the tasks whose last try left something behind (`failed` lists them and why).
  v1.post('/projects/:ref/convert-linear/content', async (req, res) => {
    const project = await findProject(req.params.ref);
    const conversion = await store.latestConversion(project.id);
    if (!conversion || conversion.status !== 'converted') fail(409, `${project.name} has no conversion to copy for`);
    const limit = Math.min(Math.max(Math.trunc(Number(req.body?.limit)) || 10, 1), 50);
    const apiUrl = (publicApiUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const progress = await copyConversionContent(store, project, conversion, { credentials: await credentialsNow(), fetch, images, apiUrl, limit, retry: req.body?.retry === true, after: Number(req.body?.after) || 0 });
    res.json({ ...progress, conversion: conversionView(await store.getConversion(conversion.id)) });
  });
  // Moves the converted issues to a "Moved to pm" state in Linear (the only step that changes Linear), a few at a time like the copying: send it
  // again until `remaining` is 0. `retry: true` takes up the ones that failed, `comment: true` leaves a line on each issue, `closed: true`
  // moves issues that were already closed too (they are left as they are otherwise).
  v1.post('/projects/:ref/convert-linear/linear', async (req, res) => {
    const project = await findProject(req.params.ref);
    const conversion = await store.latestConversion(project.id);
    if (!conversion || conversion.status !== 'converted') fail(409, `${project.name} has no conversion to tell Linear about`);
    const limit = Math.min(Math.max(Math.trunc(Number(req.body?.limit)) || 10, 1), 50);
    const progress = await moveIssuesToPmState(store, project, conversion, { credentials: await credentialsNow(), fetch, limit, retry: req.body?.retry === true, comment: req.body?.comment === true, closed: req.body?.closed === true, after: Number(req.body?.after) || 0 });
    res.json({ ...progress, conversion: conversionView(await store.getConversion(conversion.id)) });
  });
  // The newest conversion of the project (undone or not), or `null`.
  v1.get('/projects/:ref/conversion', async (req, res) => {
    const project = await findProject(req.params.ref);
    res.json(conversionView(await store.latestConversion(project.id)) ?? null);
  });
}
