'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch } from '../lib/client-api.js';
import ImageThumb from './ImageThumb.js';

const Pictures = createContext(null);

/**
 * Loads the screenshots on a task once, for the pull request and agent rows below it: the ones an agent sent in its thread and the ones
 * in the description of each pull request, which GitHub signs for a few minutes so they are read when the page opens. A row shows its own
 * with `PictureStrip`. `enabled` is false for a task that cannot have any, so nothing is asked.
 */
export function TaskPicturesProvider({ task, enabled = true, children }) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    apiFetch(`/tasks/${task.id}/pictures`).then((answer) => current && setFound(answer)).catch(() => {});
    return () => { current = false; };
  }, [task.id, enabled]);
  return <Pictures.Provider value={found}>{children}</Pictures.Provider>;
}

/** Small thumbnails of the screenshots from one place: `from` is 'pull_request' or 'thread', `link` that pull request's or thread's address. Nothing when there are none. */
export function PictureStrip({ from, link }) {
  const found = useContext(Pictures);
  const pictures = (found?.pictures || []).filter((picture) => picture.from === from && picture.link === link);
  if (!pictures.length) return null;
  return (
    <div className="markdown thumbs-small flex flex-wrap items-start gap-1.5" data-testid="task-pictures" data-image-gallery="">
      {pictures.map((picture) => <ImageThumb key={picture.url} src={picture.url} alt={picture.alt} />)}
    </div>
  );
}

/** Why a pull request's screenshots could not be read, said where they would be. */
export function PicturesProblem() {
  const found = useContext(Pictures);
  return found?.problem ? <p className="text-xs text-muted-foreground" role="status">Could not read a pull request&apos;s pictures: {found.problem}</p> : null;
}
