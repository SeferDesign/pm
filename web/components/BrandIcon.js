import { BriefcaseBusiness, CalendarDays, CircleCheck, FileText, GitBranch, Layers, ListTodo, SquareKanban } from 'lucide-react';
import { cn } from '../lib/utils.js';

// Brand marks from Simple Icons (simple-icons.org, CC0). GitHub's logo guidelines allow only black or white, so its mark
// follows the text color; ClickUp's and Linear's use their brand colors; Jira's is its own tile.
const brands = {
  github: {
    title: 'GitHub',
    color: null,
    path: 'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12'
  },
  clickup: {
    title: 'ClickUp',
    color: '#7B68EE',
    path: 'M2 18.439l3.69-2.828c1.961 2.56 4.044 3.739 6.363 3.739 2.307 0 4.33-1.166 6.203-3.704L22 18.405C19.298 22.065 15.941 24 12.053 24 8.178 24 4.788 22.078 2 18.439zM12.04 6.15l-6.568 5.66-3.036-3.52L12.055 0l9.543 8.296-3.05 3.509z'
  },
  // Jira's own logo is a blue tile with a white mark (the tile is part of the logo), so it is drawn on a 48-unit square.
  jira: {
    title: 'Jira',
    tile: { size: 48, color: '#1868DB', mark: '#fff', shape: 'M0 12C0 5.37258 5.37258 0 12 0H36C42.6274 0 48 5.37258 48 12V36C48 42.6274 42.6274 48 36 48H12C5.37258 48 0 42.6274 0 36V12Z' },
    path: 'M17.9475 31.0469H15.2429C11.1638 31.0469 8.23755 28.5484 8.23755 24.8899H22.7804C23.5341 24.8899 24.0218 25.4252 24.0218 26.1837V40.8178C20.3861 40.8178 17.9475 37.8731 17.9475 33.7684V31.0469ZM25.1303 23.7745H22.4257C18.3466 23.7745 15.4203 21.3206 15.4203 17.6621H29.9631C30.7168 17.6621 31.2489 18.1528 31.2489 18.9113V33.5454C27.6132 33.5454 25.1303 30.6007 25.1303 26.496V23.7745ZM32.3573 16.5467H29.6527C25.5736 16.5467 22.6473 14.0482 22.6473 10.3896H37.1902C37.9439 10.3896 38.4316 10.925 38.4316 11.6389V26.273C34.7959 26.273 32.3573 23.3283 32.3573 19.2236V16.5467Z'
  },
  linear: {
    title: 'Linear',
    color: '#5E6AD2',
    path: 'M2.886 4.18A11.982 11.982 0 0 1 11.99 0C18.624 0 24 5.376 24 12.009c0 3.64-1.62 6.903-4.18 9.105L2.887 4.18ZM1.817 5.626l16.556 16.556c-.524.33-1.075.62-1.65.866L.951 7.277c.247-.575.537-1.126.866-1.65ZM.322 9.163l14.515 14.515c-.71.172-1.443.282-2.195.322L0 11.358a12 12 0 0 1 .322-2.195Zm-.17 4.862 9.823 9.824a12.02 12.02 0 0 1-9.824-9.824Z'
  }
};

/** Bitbucket's own logo (SVG Repo's "Bitbucket"): a white tile with a blue bucket, whose lower corner has a gradient. */
function Bitbucket({ className, title }) {
  return (
    <svg viewBox="0 0 512 512" className={cn('size-4 shrink-0', className)} role={title ? 'img' : undefined} aria-hidden={title ? undefined : 'true'} aria-label={title}>
      <rect width="512" height="512" rx="15%" fill="#fff" />
      <path fill="#2684ff" d="M422 130a10 10 0 00-9.9-11.7H100.5a10 10 0 00-10 11.7L136 409a10 10 0 009.9 8.4h221c5 0 9.2-3.5 10 -8.4L422 130zM291 316.8h-69.3l-18.7-98h104.8z" />
      <path fill="url(#bitbucket-gradient)" d="M59.632 25.2H40.94l-3.1 18.3h-13v18.9H52c1 0 1.7-.7 1.8-1.6l5.8-35.6z" transform="translate(89.8 85) scale(5.3285)" />
      <linearGradient id="bitbucket-gradient" x2="1" gradientTransform="rotate(141 22.239 22.239) scale(31.4)" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#0052cc" />
        <stop offset="1" stopColor="#2684ff" />
      </linearGradient>
    </svg>
  );
}

// The plain icons for `plain` (the same ones the Apple apps use), for anyone who turned source logos off.
const plainIcons = { github: GitBranch, clickup: CircleCheck, linear: Layers, jira: SquareKanban, bitbucket: GitBranch, pm: ListTodo };

/** A source's logo (a plain file icon for any other), or with `plain` a neutral icon in its place. Decorative unless given a `title`. */
export default function BrandIcon({ source, className, title, plain }) {
  if (plain) {
    const Plain = plainIcons[source] || FileText;
    return <Plain className={cn('size-4 shrink-0', className)} aria-hidden={title ? undefined : 'true'} aria-label={title} />;
  }
  if (source === 'bitbucket') return <Bitbucket className={className} title={title} />;
  // Tasks that live in pm have no logo but pm's own: a checklist, in the text color.
  if (source === 'pm') return <ListTodo className={cn('size-4 shrink-0', className)} aria-hidden={title ? undefined : 'true'} aria-label={title} />;
  const brand = brands[source];
  if (source === 'google') return <CalendarDays className={cn('size-4 shrink-0', className)} aria-hidden={title ? undefined : 'true'} aria-label={title} />;
  if (source === 'biz') return <BriefcaseBusiness className={cn('size-4 shrink-0', className)} aria-hidden={title ? undefined : 'true'} aria-label={title} />;
  if (!brand) return <FileText className={cn('size-4 shrink-0', className)} aria-hidden={title ? undefined : 'true'} aria-label={title} />;
  if (brand.tile) {
    return (
      <svg viewBox={`0 0 ${brand.tile.size} ${brand.tile.size}`} className={cn('size-4 shrink-0', className)}
        role={title ? 'img' : undefined} aria-hidden={title ? undefined : 'true'} aria-label={title}>
        <path d={brand.tile.shape} fill={brand.tile.color} />
        <path d={brand.path} fill={brand.tile.mark} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={cn('size-4 shrink-0', className)} fill={brand.color || 'currentColor'}
      role={title ? 'img' : undefined} aria-hidden={title ? undefined : 'true'} aria-label={title}>
      <path d={brand.path} />
    </svg>
  );
}
