'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@seferdesign/ui';
import OnboardingForm from './OnboardingForm.js';

/** Add client, over the list. `initiallyOpen` is for a link that asks for it (the palette, Biz). */
export default function AddClient({ initiallyOpen = false, initialName = '', sources, clients }) {
  const router = useRouter();
  const [open, setOpen] = useState(initiallyOpen);
  const change = (next) => { setOpen(next); if (!next && initiallyOpen) router.replace('/clients'); };
  return (
    <>
      <Button type="button" size="sm" onClick={() => setOpen(true)}><Plus aria-hidden="true" /> Add client</Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogTitle>Add client</DialogTitle>
          <DialogDescription className="sr-only">A client and, if you like, its first project</DialogDescription>
          <OnboardingForm sources={sources} clients={clients} initialName={initialName} onCancel={() => change(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}
