// Moving a project's Linear tasks into pm (SDC-288): the dry run, the conversion and its undo. See convert-linear.js.
import { convertProject, planConversion, undoProjectConversion } from '../convert-linear.js';
import { fail } from './inputs.js';

/** A conversion as the apps show it: what it did, not every row it touched. */
export const conversionView = (conversion) => conversion && {
  id: conversion.id, project_id: conversion.project_id, status: conversion.status, summary: conversion.summary,
  tasks: conversion.items.length, relinked: conversion.relinks.length, created_at: conversion.created_at, undone_at: conversion.undone_at
};

export function conversionRoutes({ credentialsNow, fetch, findProject, store, v1 }) {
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
    res.json(conversionView(await undoProjectConversion(store, project)));
  });
  // The newest conversion of the project (undone or not), or `null`.
  v1.get('/projects/:ref/conversion', async (req, res) => {
    const project = await findProject(req.params.ref);
    res.json(conversionView(await store.latestConversion(project.id)) ?? null);
  });
}
