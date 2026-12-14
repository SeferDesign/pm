'use client';

import { createContext, useContext, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { previewOf, taskPreviewItems } from '../lib/task-preview.js';

const PreviewContext = createContext(previewOf());

/** What a task's row shows, for every row below it. */
export function TaskPreviewProvider({ preview, children }) {
  return <PreviewContext.Provider value={previewOf(preview)}>{children}</PreviewContext.Provider>;
}

export const useTaskPreview = () => useContext(PreviewContext);

/** One switch for each thing a task's row can show. A choice applies at once and is saved with you. */
export function TaskPreviewSettings({ sample }) {
  const router = useRouter();
  const saved = useTaskPreview();
  const [preview, setPreview] = useState(saved);
  const choose = async (key, shown) => {
    const before = preview;
    setPreview({ ...preview, [key]: shown });
    try {
      setPreview(previewOf((await apiFetch('/preferences', { method: 'PATCH', body: { task_preview: { [key]: shown } } })).task_preview));
      router.refresh();
    } catch (error) {
      setPreview(before);
      toast.error('Could not save that', { description: error.message });
    }
  };
  return (
    <div className="grid gap-3">
      {sample ? <TaskPreviewProvider preview={preview}>{sample}</TaskPreviewProvider> : null}
      <div className="grid gap-1">
        {taskPreviewItems.map(([key, name, description]) => (
          <label key={key} className="flex items-start gap-3 py-1.5">
            <input type="checkbox" className="mt-1 size-4 shrink-0" checked={preview[key]} onChange={(event) => choose(key, event.target.checked)} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{name}</span>
              <span className="block text-sm text-muted-foreground">{description}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
