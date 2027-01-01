'use client';

import { useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { displaySrc, stepIndex } from '../lib/images.js';
import { captionOf } from '../lib/pictures.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@seferdesign/ui';

const labelOf = (alt) => (alt && alt !== 'image' ? alt : 'Picture');

/**
 * The pictures shown together with this one: those in the nearest element marked `data-image-gallery` (a Markdown text, or the screenshots
 * of a task), in page order. Always includes the picture itself, so a picture outside any gallery is a gallery of one.
 */
function galleryAround(button, own) {
  const container = button?.closest('[data-image-gallery]');
  const buttons = container ? [...container.querySelectorAll('button[data-full-src]')] : [];
  const at = buttons.indexOf(button);
  return at >= 0 ? { items: buttons.map((item) => ({ src: item.dataset.fullSrc, alt: item.dataset.alt || '' })), index: at } : { items: [own], index: 0 };
}

/**
 * A picture in Markdown as a thumbnail: tapping it shows the whole picture in a lightbox, and when the text has more pictures the
 * lightbox steps between them (arrows, the left and right keys). A picture's caption is written under it there. A picture that will not load (one behind another system's
 * sign-in, say) shows as a link to where it is.
 */
export default function ImageThumb({ src, alt = '' }) {
  const [gallery, setGallery] = useState(null);
  const [failed, setFailed] = useState(false);
  if (failed) return <a href={src} target="_blank" rel="noopener noreferrer">{alt || src}</a>;
  const current = gallery ? gallery.items[gallery.index] : null;
  const shown = current ? displaySrc(current.src) : null;
  const label = labelOf(current?.alt);
  const caption = current ? captionOf(current) : '';
  const step = (delta) => setGallery((now) => ({ ...now, index: stepIndex(now.index, now.items.length, delta) }));
  return (
    <>
      <button
        type="button" className="thumb" data-full-src={src} data-alt={alt} aria-label={`${labelOf(alt)}: show larger`}
        onClick={(event) => setGallery(galleryAround(event.currentTarget, { src, alt }))}
      >
        <img src={displaySrc(src)} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </button>
      <Dialog open={Boolean(gallery)} onOpenChange={(open) => !open && setGallery(null)}>
        <DialogContent
          className="h-[96vh] max-h-[96vh] w-[96vw] max-w-none grid-rows-[minmax(0,1fr)_auto] gap-2 bg-scrim/90 p-3 text-scrim-foreground"
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
            if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
          }}
        >
          <DialogTitle className="sr-only">{label}</DialogTitle>
          <DialogDescription className="sr-only">The picture at its full size.</DialogDescription>
          {gallery ? (
            <>
              <div className="relative min-h-0">
                <img key={shown} src={shown} alt={current.alt} referrerPolicy="no-referrer" className="size-full rounded object-contain" />
                {gallery.items.length > 1 ? (
                  <>
                    <button type="button" aria-label="Previous picture" disabled={gallery.index === 0} onClick={() => step(-1)}
                      className="absolute left-1 top-1/2 -translate-y-1/2 rounded-full bg-scrim/60 p-1.5 text-scrim-foreground hover:bg-scrim/80 disabled:opacity-30">
                      <ChevronLeft className="size-5" aria-hidden="true" />
                    </button>
                    <button type="button" aria-label="Next picture" disabled={gallery.index === gallery.items.length - 1} onClick={() => step(1)}
                      className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full bg-scrim/60 p-1.5 text-scrim-foreground hover:bg-scrim/80 disabled:opacity-30">
                      <ChevronRight className="size-5" aria-hidden="true" />
                    </button>
                  </>
                ) : null}
              </div>
              <div className="grid gap-1.5">
                {caption ? <p className="line-clamp-4 text-center text-sm text-scrim-foreground" data-testid="lightbox-caption">{caption}</p> : null}
                <div className="flex items-center justify-center gap-3 text-xs text-scrim-foreground/70">
                  {gallery.items.length > 1 ? <span aria-live="polite">{gallery.index + 1} of {gallery.items.length}</span> : null}
                  <a href={shown} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 hover:text-scrim-foreground">
                    <ExternalLink className="size-3" aria-hidden="true" />Open the original
                  </a>
                </div>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
