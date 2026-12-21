import Link from 'next/link';
import { FolderKanban, Users } from 'lucide-react';
import { clientColor } from '../lib/format.js';
import { badgeVariants } from '@seferdesign/ui';

const pill = `${badgeVariants({ variant: 'outline' })} px-1.5 py-0 text-[11px] font-normal text-muted-foreground hover:text-foreground`;

/** A client as a pill: the same icon everywhere (tinted with the client's colour), linking to the client. */
export function ClientPill({ slug, name, color, task }) {
  const tint = color || (task ? clientColor(task) : undefined);
  return <Link href={`/clients/${slug}`} className={pill}><Users style={tint ? { color: tint } : undefined} aria-hidden="true" />{name}</Link>;
}

/** A project as a pill: the same icon everywhere, linking to the project. */
export function ProjectPill({ id, name }) {
  return <Link href={`/projects/${id}`} className={pill}><FolderKanban aria-hidden="true" />{name}</Link>;
}
