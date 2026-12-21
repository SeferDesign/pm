import { BriefcaseBusiness, CalendarDays } from 'lucide-react';
import { SourceLogo } from '@seferdesign/ui';
import { cn } from '../lib/utils.js';

/**
 * A source's logo (`SourceLogo` from the brand's UI package), plus the two marks only pm has: Google's calendar and Biz's briefcase.
 * With `plain` a neutral icon takes the logo's place; decorative unless given a `title`.
 */
export default function BrandIcon({ source, className, title, plain }) {
  const Own = !plain && { google: CalendarDays, biz: BriefcaseBusiness }[source];
  if (Own) return <Own className={cn('size-4 shrink-0', className)} aria-hidden={title ? undefined : 'true'} aria-label={title} />;
  return <SourceLogo source={source} className={className} title={title} plain={plain} />;
}
