'use client';

import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { displaySrc } from '../lib/images.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';

/**
 * A picture in Markdown as a thumbnail: tapping it shows the whole picture in a lightbox. A picture that will not load (one
 * behind another system's sign-in, say) shows as a link to where it is.
 */
export default function ImageThumb({ src, alt = '' }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const shown = displaySrc(src);
  const label = alt && alt !== 'image' ? alt : 'Picture';
  if (failed) return <a href={src} target="_blank" rel="noopener noreferrer">{alt || src}</a>;
  return (
    <>
      <button type="button" className="thumb" onClick={() => setOpen(true)} aria-label={`${label}: show larger`}>
        <img src={shown} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-max max-w-[min(96vw,72rem)] gap-2 bg-black/90 p-3 text-white">
          <DialogTitle className="sr-only">{label}</DialogTitle>
          <DialogDescription className="sr-only">The picture at its full size.</DialogDescription>
          <img src={shown} alt={alt} referrerPolicy="no-referrer" className="mx-auto max-h-[80vh] max-w-full rounded object-contain" />
          <a href={shown} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center gap-1.5 text-xs text-white/70 hover:text-white">
            <ExternalLink className="size-3" aria-hidden="true" />Open the original
          </a>
        </DialogContent>
      </Dialog>
    </>
  );
}
