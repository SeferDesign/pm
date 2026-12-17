'use client';

import { useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils.js';

const Dialog = DialogPrimitive.Root;

/**
 * A strip along a dialog's top edge that moves the dialog when it is dragged (the search and New Task dialogs, which sit over the
 * page you are reading). The offset is kept in the dialog, so each opening starts centred again, and the dialog is held on screen.
 */
function useDragHandle(contentRef) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const start = useRef(null);
  const handle = {
    onPointerDown(event) {
      if (event.button !== 0 || !contentRef.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { x: event.clientX, y: event.clientY, from: offset, box: contentRef.current.getBoundingClientRect() };
    },
    onPointerMove(event) {
      const drag = start.current;
      if (!drag) return;
      // Keep the dialog's top edge and at least a strip of each side in view, so the handle can always be grabbed again.
      const grip = 48;
      const dx = Math.min(Math.max(event.clientX - drag.x, grip - drag.box.right), window.innerWidth - grip - drag.box.left);
      const dy = Math.min(Math.max(event.clientY - drag.y, -drag.box.top), window.innerHeight - grip - drag.box.top);
      setOffset({ x: drag.from.x + dx, y: drag.from.y + dy });
    },
    onPointerUp() { start.current = null; },
    onPointerCancel() { start.current = null; }
  };
  return { offset, handle };
}

function DialogContent({ className, children, draggable = false, style, ...props }) {
  const contentRef = useRef(null);
  const { offset, handle } = useDragHandle(contentRef);
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
      <DialogPrimitive.Content
        ref={contentRef}
        className={cn('fixed left-1/2 top-1/2 z-50 grid max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-lg border border-border bg-background p-6 shadow-lg', className)}
        style={draggable && (offset.x || offset.y) ? { ...style, transform: `translate(${offset.x}px, ${offset.y}px)` } : style}
        {...props}
      >
        {draggable ? (
          <div aria-hidden="true" title="Drag to move" {...handle} className="group absolute inset-x-0 top-0 z-10 h-4 cursor-grab touch-none select-none active:cursor-grabbing">
            <span className="absolute left-1/2 top-1.5 h-1 w-8 -translate-x-1/2 rounded-full bg-border opacity-0 transition-opacity group-hover:opacity-100 motion-reduce:transition-none" />
          </div>
        ) : null}
        {children}
        <DialogPrimitive.Close className="absolute right-4 top-4 rounded-sm opacity-70 hover:opacity-100" aria-label="Close">
          <X className="size-4" aria-hidden="true" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

const DialogTitle = ({ className, ...props }) => <DialogPrimitive.Title className={cn('text-lg font-semibold', className)} {...props} />;
const DialogDescription = ({ className, ...props }) => <DialogPrimitive.Description className={cn('text-sm text-muted-foreground', className)} {...props} />;

export { Dialog, DialogContent, DialogDescription, DialogTitle };
