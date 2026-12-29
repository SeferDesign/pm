'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { ExternalLink, File, FileText, Film, Link2, Music } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { linkTarget } from '../lib/format.js';
import { hostOf, linkImageSrc } from '../lib/images.js';
import { Skeleton } from '@seferdesign/ui';
import { artifactGroups, decisionArtifacts } from '../lib/pictures.js';
import CaptionedPictures from './CaptionedPictures.js';
import ImageThumb from './ImageThumb.js';
import { useTaskPage } from './TaskPageContext.js';

const Artifacts = createContext(null);

/**
 * Loads what a task's work left to look at once (SDC-287): screenshots (the ones an agent sent in its thread, and the ones in the
 * description of each pull request, which GitHub signs for a few minutes so they are read when the page opens) and links to other
 * sites (from the agent's last reply and the pull requests' descriptions). A ClickUp task also has what is attached to it there (SDC-315).
 * `enabled` is false for a task that cannot have any, so
 * nothing is asked.
 */
export function TaskArtifactsProvider({ task, enabled = true, children }) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    apiFetch(`/tasks/${task.id}/artifacts`).then((answer) => current && setFound(answer)).catch(() => {});
    return () => { current = false; };
  }, [task.id, enabled]);
  return <Artifacts.Provider value={found}>{children}</Artifacts.Provider>;
}

/** What the task's work left to look at, once read; null until then. */
export const useArtifacts = () => useContext(Artifacts);

/** The screenshots the review card shows: the first few. The full list is below only when there is more than these. */
export const reviewPictures = (found) => (found?.artifacts || []).filter((item) => item.kind === 'image').slice(0, 4);

/** Small thumbnails of the screenshots from one pull request (`link` is its address), as the Wrap up page lists them. Nothing when there are none. */
export function PictureStrip({ from, link }) {
  const found = useContext(Artifacts);
  const pictures = (found?.artifacts || []).filter((item) => item.kind === 'image' && item.from === from && item.link === link);
  if (!pictures.length) return null;
  return (
    <div className="markdown thumbs-small flex flex-wrap items-start gap-1.5" data-testid="task-pictures" data-image-gallery="">
      {pictures.map((picture) => <ImageThumb key={picture.url} src={picture.url} alt={picture.alt} />)}
    </div>
  );
}

/** A link as a card: the page's own picture, site, title and description (Open Graph), read through pm when the card shows. */
export function LinkCard({ url, title }) {
  const [card, setCard] = useState(undefined);
  const [pictureFailed, setPictureFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setCard(undefined);
    apiFetch(`/link-preview?url=${encodeURIComponent(url)}`).then((answer) => current && setCard(answer)).catch(() => current && setCard(null));
    return () => { current = false; };
  }, [url]);
  const host = hostOf(url);
  const heading = card?.title || title || host;
  const picture = card?.image && !pictureFailed ? linkImageSrc(card.image) : null;
  return (
    <a href={url} {...linkTarget(url)} data-testid="artifact-link" aria-label={`${heading} (opens ${host})`}
      className="group flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground no-underline transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {card === undefined ? <Skeleton className="aspect-[1.91/1] w-full rounded-none" /> : picture ? (
        <img src={picture} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setPictureFailed(true)} className="aspect-[1.91/1] w-full border-b border-border bg-muted object-cover" />
      ) : null}
      <div className="grid gap-1 p-3">
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Link2 className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{card?.site || host}</span>
          <ExternalLink className="ml-auto size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
        </span>
        <span className="line-clamp-2 text-sm font-medium">{heading}</span>
        {card?.description ? <span className="line-clamp-2 text-xs text-muted-foreground">{card.description}</span> : null}
        {!card?.title && !title ? <span className="truncate text-xs text-muted-foreground">{url}</span> : null}
      </div>
    </a>
  );
}

const fileKind = (mimetype = '') => (/^video\//.test(mimetype) ? [Film, 'Video'] : /^audio\//.test(mimetype) ? [Music, 'Audio']
  : mimetype === 'application/pdf' ? [FileText, 'PDF'] : /^text\//.test(mimetype) ? [FileText, 'Text'] : [File, 'File']);
const fileSize = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes ? `${Math.max(1, Math.round(bytes / 1024))} KB` : '');

/** A file that is not a picture (a video, a document), or a link where there is little room, as a row that opens it. */
function FileRow({ file }) {
  const link = file.kind === 'link';
  const [Icon, kind] = link ? [Link2, hostOf(file.url)] : fileKind(file.mimetype || '');
  const title = file.title || (link ? file.url : '');
  return (
    <a href={file.url} {...linkTarget(file.url)} data-testid={link ? 'artifact-link' : 'artifact-file'}
      className="group flex min-w-0 items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-card-foreground no-underline transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-sm font-medium" title={title}>{title}</span>
        <span className="text-xs text-muted-foreground">{[kind, fileSize(file.size)].filter(Boolean).join(', ')}</span>
      </span>
      <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </a>
  );
}

/**
 * Everything a task's work left to look at, in one place (SDC-287), by the pull request or thread it came from (SDC-303): the screenshots with
 * their captions (one gallery to step through, a before beside its after), then the links to other sites as cards. Nothing at all for a task without any.
 */
export function TaskArtifacts() {
  const found = useContext(Artifacts);
  const page = useTaskPage();
  const all = found?.artifacts || [];
  // Under a review card that already shows every one of them, only what could not be read is said.
  const groups = page?.reviewing && reviewPictures(found).length === all.length ? [] : artifactGroups(all);
  if (!groups.length && !found?.problem) return null;
  if (!groups.length) return <p className="text-xs text-muted-foreground" role="status">Could not read all artifacts: {found.problem}</p>;
  return (
    <section className="grid gap-3" data-testid="task-artifacts">
      <div className="section-heading"><h2>Artifacts</h2></div>
      <div className="grid gap-4" data-image-gallery="">
        {groups.map((group) => {
          const pictures = group.items.filter((item) => item.kind === 'image');
          const files = group.items.filter((item) => item.kind === 'file');
          const links = group.items.filter((item) => item.kind === 'link');
          return (
            <div key={group.key} className="grid gap-2" data-testid="artifact-group">
              <h3 className="text-xs font-medium text-muted-foreground">{group.name}</h3>
              {pictures.length ? <CaptionedPictures pictures={pictures} /> : null}
              {files.length ? (
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {files.map((file) => <li key={file.url} className="grid min-w-0"><FileRow file={file} /></li>)}
                </ul>
              ) : null}
              {links.length ? (
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {links.map((link) => <li key={link.url} className="grid min-w-0"><LinkCard url={link.url} title={link.title} /></li>)}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>
      {found.problem ? <p className="text-xs text-muted-foreground" role="status">Could not read all artifacts: {found.problem}</p> : null}
    </section>
  );
}

/**
 * The artifacts that bear on a decision (SDC-335), shown in Decide: screenshots, then files and links as rows, so the actions stay close.
 * `asking` are the threads with a question open. Nothing at all when there are none.
 */
export function DecisionArtifacts({ taskId, asking }) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    let current = true;
    apiFetch(`/tasks/${taskId}/artifacts`).then((answer) => current && setFound(answer)).catch(() => {});
    return () => { current = false; };
  }, [taskId]);
  const items = decisionArtifacts(found?.artifacts || [], asking);
  if (!items.length) return null;
  const pictures = items.filter((item) => item.kind === 'image');
  const rows = items.filter((item) => item.kind !== 'image');
  return (
    <section className="grid min-w-0 gap-2" data-testid="decision-artifacts" aria-label="Artifacts">
      <h3 className="text-xs font-medium text-muted-foreground">Artifacts</h3>
      {pictures.length ? <div data-image-gallery=""><CaptionedPictures pictures={pictures} /></div> : null}
      {rows.length ? (
        <ul className="grid gap-2 sm:grid-cols-2">
          {rows.map((item) => <li key={item.url} className="grid min-w-0"><FileRow file={item} /></li>)}
        </ul>
      ) : null}
    </section>
  );
}
