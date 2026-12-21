import { TriangleAlert } from 'lucide-react';
import { Badge } from '@seferdesign/ui';

/** What an agent left that is saved nowhere but its worktree: "3 uncommitted · 2 unpushed", with the whole of it as the tooltip. */
export default function WorkLeftBadge({ left }) {
  return (
    <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-warning" title={`The agent left work only in its worktree: ${left.text}`}>
      <TriangleAlert className="size-3" aria-hidden="true" />{left.short}
    </Badge>
  );
}
