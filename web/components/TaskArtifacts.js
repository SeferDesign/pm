'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { ExternalLink, Link2 } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { linkTarget } from '../lib/format.js';
import { hostOf, linkImageSrc } from '../lib/images.js';
import { Skeleton } from '@seferdesign/ui';
import { artifactGroups } from '../lib/pictures.js';
import CaptionedPictures from './CaptionedPictures.js';
import ImageThumb from './ImageThumb.js';

const Artifacts = createContext(null);

/**
 * Loads what a task's work left to look at once (SDC-287): screenshots (the ones an agent sent in its thread, and the ones in the
 * description of each pull request, which GitHub signs for a few minutes so they are read when the page opens) and links to other
 * sites (from the agent's last reply and the pull requests' descriptions). `enabled` is false for a task that cannot have any, so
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

/**
 * Everything a task's work left to look at, in one place (SDC-287), by the pull request or thread it came from (SDC-303): the screenshots with
 * their captions (one gallery to step through, a before beside its after), then the links to other sites as cards. Nothing at all for a task without any.
 */
export function TaskArtifacts() {
  const found = useContext(Artifacts);
  const groups = artifactGroups(found?.artifacts || []);
  if (!groups.length && !found?.problem) return null;
  return (
    <section className="grid gap-3" data-testid="task-artifacts">
      <div className="section-heading"><h2>Artifacts</h2></div>
      <div className="grid gap-4" data-image-gallery="">
        {groups.map((group) => {
          const pictures = group.items.filter((item) => item.kind === 'image');
          const links = group.items.filter((item) => item.kind === 'link');
          return (
            <div key={group.key} className="grid gap-2" data-testid="artifact-group">
              <h3 className="text-xs font-medium text-muted-foreground">{group.name}</h3>
              {pictures.length ? <CaptionedPictures pictures={pictures} /> : null}
              {links.length ? (
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {links.map((link) => <li key={link.url} className="grid min-w-0"><LinkCard url={link.url} title={link.title} /></li>)}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>
      {found.problem ? <p className="text-xs text-muted-foreground" role="status">Could not read a pull request&apos;s artifacts: {found.problem}</p> : null}
    </section>
  );
}
