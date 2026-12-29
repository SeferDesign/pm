'use client';

import { Clipboard, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@seferdesign/ui';

/** Copies `text`. With `iconOnly` it is just the copy icon (labelled for screen readers), to sit beside the thing it copies. */
export default function CopyButton({ text, label = 'Copy', iconOnly = false, onCopied }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied');
      onCopied?.();
    } catch (error) {
      toast.error('Could not copy', { description: error.message });
    }
  }
  if (iconOnly) return <Button type="button" variant="ghost" size="icon" className="size-7" onClick={copy} aria-label={label} title={label}><Copy aria-hidden="true" /></Button>;
  return <Button type="button" variant="outline" size="sm" onClick={copy}><Clipboard aria-hidden="true" /> {label}</Button>;
}
