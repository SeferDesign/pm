'use client';

import dynamic from 'next/dynamic';

/** Markdown, loaded when it is first shown (react-markdown and its plugins are about 50 kB gzipped). Takes the same props. */
const LazyMarkdown = dynamic(() => import('./Markdown.js'), {
  loading: () => <p className="py-2 text-sm text-muted-foreground" role="status">Loading…</p>
});

export default LazyMarkdown;
