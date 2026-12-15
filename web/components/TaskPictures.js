'use client';

import { useEffect, useState } from 'react';
import { Images } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { linkTarget, pullRequestLabel } from '../lib/format.js';
import ImageThumb from './ImageThumb.js';

/** The pictures in a row, by where they came from: an agent's thread or a pull request's description. */
function groupsOf(pictures) {
  const groups = [];
  for (const picture of pictures) {
    let group = groups.find((item) => item.from === picture.from && item.link === picture.link);
    if (!group) groups.push(group = { from: picture.from, link: picture.link, pictures: [] });
    group.pictures.push(picture);
  }
  return groups;
}

/**
 * The screenshots on a task: the ones an agent sent in its thread (when no pull request was asked for) and the ones in the description
 * of its pull request, which GitHub signs for a few minutes so they are read when the page opens. Shows nothing until there is one.
 */
export default function TaskPictures({ task }) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    let current = true;
    apiFetch(`/tasks/${task.id}/pictures`).then((answer) => current && setFound(answer)).catch(() => {});
    return () => { current = false; };
  }, [task.id]);
  if (!found?.pictures?.length) return null;
  return (
    <section className="grid gap-2" data-testid="task-pictures" data-image-gallery="">
      <div className="section-heading"><h2>Screenshots</h2></div>
      {groupsOf(found.pictures).map((group) => (
        <div key={`${group.from}-${group.link}`} className="grid gap-1">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Images className="size-3.5" aria-hidden="true" />
            {group.from === 'pull_request'
              ? <span>In the description of <a href={group.link} {...linkTarget(group.link)} className="hover:text-foreground hover:underline">pull request {pullRequestLabel(group.link)}</a></span>
              : <span>Sent by the agent in its thread</span>}
          </p>
          <div className="markdown flex flex-wrap items-start gap-2">
            {group.pictures.map((picture) => <ImageThumb key={picture.url} src={picture.url} alt={picture.alt} />)}
          </div>
        </div>
      ))}
      {found.problem ? <p className="text-xs text-muted-foreground" role="status">Could not read a pull request&apos;s pictures: {found.problem}</p> : null}
    </section>
  );
}
