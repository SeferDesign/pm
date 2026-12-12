'use client';

import dynamic from 'next/dynamic';

/**
 * MarkdownEditor, loaded when it is first shown. CodeMirror is about 200 kB gzipped, and the New task dialog (in the app
 * shell) holds one, so a static import put it in every page's JavaScript. Takes the same props.
 */
const LazyMarkdownEditor = dynamic(() => import('./MarkdownEditor.js'), {
  ssr: false,
  loading: () => <p className="py-2 text-sm text-muted-foreground" role="status">Loading the editor…</p>
});

export default LazyMarkdownEditor;
