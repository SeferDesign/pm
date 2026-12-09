'use client';

import { Clipboard } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from './ui/button.js';

export default function CopyButton({ text, label = 'Copy' }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied');
    } catch (error) {
      toast.error('Could not copy', { description: error.message });
    }
  }
  return <Button type="button" variant="outline" size="sm" onClick={copy}><Clipboard aria-hidden="true" /> {label}</Button>;
}
