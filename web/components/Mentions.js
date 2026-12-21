'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ExternalLink, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { sourceLabels, timeAgo } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';
import { Button } from '@seferdesign/ui';

/**
 * Where you were @-mentioned (GitHub, Linear, ClickUp): not tasks of pm's, so each row opens the thread at its source. Dismissing one
 * takes it off at once; a newer mention on the same thread comes back as a new one.
 */
export default function Mentions({ mentions }) {
  const router = useRouter();
  const [gone, setGone] = useState([]);
  const dismiss = async (mention) => {
    setGone((keys) => [...keys, mention.key]);
    try {
      await apiFetch('/attention/mentions/dismiss', { method: 'POST', body: { key: mention.key } });
      router.refresh();
    } catch (error) {
      setGone((keys) => keys.filter((key) => key !== mention.key));
      toast.error('Could not dismiss that', { description: error.message });
    }
  };
  const shown = mentions.filter((mention) => !gone.includes(mention.key));
  return (
    <ul className="task-list">
      {shown.map((mention) => (
        <li key={mention.key} className="task-row">
          <BrandIcon source={mention.source} className="size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <a href={mention.url} target="_blank" rel="noopener noreferrer" className="task-title hover:underline">{mention.title}</a>
            {mention.excerpt ? <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{mention.excerpt}</p> : null}
            <div className="task-meta">
              <span>{mention.by ? `${mention.by} mentioned you` : 'You were mentioned'}</span>
              {mention.ref ? <span>{mention.ref}</span> : null}
              <span>{sourceLabels[mention.source] || mention.source}</span>
              <span>{timeAgo(mention.at)}</span>
            </div>
          </div>
          <div className="task-actions">
            <a href={mention.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${mention.ref || mention.title} at ${sourceLabels[mention.source] || mention.source}`} className="inline-flex size-8 items-center justify-center text-muted-foreground hover:text-foreground">
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
            <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => dismiss(mention)} aria-label={`Dismiss the mention in ${mention.title}`} title="Dismiss">
              <X className="text-muted-foreground" aria-hidden="true" />
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
