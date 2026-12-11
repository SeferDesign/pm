import Link from 'next/link';
import { Handshake, Rocket } from 'lucide-react';
import PageHeading from '../../components/PageHeading.js';

export const metadata = { title: 'Workflows' };

const workflows = [
  { href: '/workflows/onboarding', title: 'Onboarding', icon: Rocket, iconColor: 'text-orange-600 dark:text-orange-400', help: 'Set up a new client, or a new project for a client that is already a Linear initiative.' },
  { href: '/workflows/meeting', title: 'Meeting', icon: Handshake, iconColor: 'text-teal-600 dark:text-teal-400', help: 'Pick a client and project and start a note for the meeting, with room for an agenda, notes and action items.' }
];

export default function WorkflowsPage() {
  return (
    <>
      <PageHeading title="Workflows" description="Things you do again and again, each one a few questions away." />
      <ul className="grid gap-3 sm:grid-cols-2">
        {workflows.map((item) => (
          <li key={item.href}>
            <Link href={item.href} className="flex h-full flex-col gap-1 rounded-lg border border-border p-4 hover:bg-accent">
              <span className="flex items-center gap-2 font-medium"><item.icon className={`size-4 ${item.iconColor}`} aria-hidden="true" />{item.title}</span>
              <span className="text-sm text-muted-foreground">{item.help}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
