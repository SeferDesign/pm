import Link from 'next/link';
import { FolderKanban, Users } from 'lucide-react';
import { clientColor } from '../lib/format.js';
import { badgeVariants } from '@seferdesign/ui';

const pill = `${badgeVariants({ variant: 'outline' })} px-1.5 py-0 text-[11px] font-normal text-muted-foreground hover:text-foreground`;

/**
 * A client as a pill: the same icon everywhere (tinted with the client's colour), linking to the client. In a list row it shows the client's
 * abbreviation (`short`), with the name in the tooltip and read out.
 */
export function ClientPill({ slug, name, short, color, task }) {
  const tint = color || (task ? clientColor(task) : undefined);
  return (
    <Link href={`/clients/${slug}`} data-slot="badge" className={pill} title={short ? name : undefined}>
      <Users style={tint ? { color: tint } : undefined} aria-hidden="true" />{short ? <><span aria-hidden="true">{short}</span><span className="sr-only">{name}</span></> : name}
    </Link>
  );
}

/**
 * A project as a pill: the same icon everywhere, linking to the project. In a list row it also stands for the client, whose color tints the
 * icon (`color`); `client`, its name, is then in the tooltip and read out, so it does not rest on color.
 */
export function ProjectPill({ id, name, client, color }) {
  return (
    <Link href={`/projects/${id}`} data-slot="badge" className={pill} title={client ? `${client}, ${name}` : undefined}>
      <FolderKanban style={color ? { color } : undefined} aria-hidden="true" />{client ? <span className="sr-only">{client}, </span> : null}{name}
    </Link>
  );
}
