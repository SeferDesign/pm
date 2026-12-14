'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils.js';

const Sheet = DialogPrimitive.Root;

/**
 * A pane that slides in from the edge: on a wide screen a column down the right-hand side, on a narrow one a sheet up from the bottom.
 * Escape, the Close button and a click outside close it.
 */
function SheetContent({ className, children, ...props }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30" />
      <DialogPrimitive.Content
        className={cn(
          'fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col overflow-y-auto rounded-t-xl border-t border-border bg-background p-5 shadow-lg',
          'md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[26rem] md:max-w-[90vw] md:rounded-none md:border-l md:border-t-0',
          className
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="absolute right-4 top-4 rounded-sm opacity-70 hover:opacity-100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" aria-label="Close">
          <X className="size-4" aria-hidden="true" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

const SheetTitle = ({ className, ...props }) => <DialogPrimitive.Title className={cn('pr-8 text-lg font-semibold leading-snug [overflow-wrap:anywhere]', className)} {...props} />;
const SheetDescription = ({ className, ...props }) => <DialogPrimitive.Description className={cn('text-sm text-muted-foreground', className)} {...props} />;

export { Sheet, SheetContent, SheetDescription, SheetTitle };
