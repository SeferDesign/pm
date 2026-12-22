import { captionOf, pairPictures } from '../lib/pictures.js';
import ImageThumb from './ImageThumb.js';

/** One thumbnail with what it shows written under it. */
function Figure({ picture }) {
  const caption = captionOf(picture);
  return (
    <figure className="grid min-w-0 max-w-full content-start justify-items-start gap-1">
      <ImageThumb src={picture.url} alt={picture.alt || ''} />
      {caption ? <figcaption className="max-w-64 text-xs text-muted-foreground">{caption}</figcaption> : null}
    </figure>
  );
}

/** Screenshots with captions, a before beside its after (SDC-303). The lightbox steps through those in the nearest `data-image-gallery`. */
export default function CaptionedPictures({ pictures }) {
  return (
    <div className="markdown thumbs-small thumbs-captioned flex flex-wrap items-start gap-3" data-testid="task-pictures">
      {pairPictures(pictures).map((group) => (group.length > 1 ? (
        <div key={group[0].url} className="grid w-fit max-w-full grid-cols-2 items-start gap-2 rounded-lg border border-border p-2" data-testid="picture-pair">
          {group.map((picture) => <Figure key={picture.url} picture={picture} />)}
        </div>
      ) : <Figure key={group[0].url} picture={group[0]} />))}
    </div>
  );
}
