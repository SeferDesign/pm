'use client';

import { createContext, useContext } from 'react';
import Link from 'next/link';
import { cn } from '../lib/utils.js';

// Whose pm this is (BRAND_NAME and BRAND_LOGO in .env), given once by the layout so the sidebar and the pages shown
// without the app around them (sign in, recover a password, approve an app) draw the same mark.
const BrandContext = createContext({ name: '', logo: '' });
export const BrandProvider = BrandContext.Provider;

/** The owner's logo with a small pm mark after it. With no logo (or the collapsed sidebar), the mark alone, larger. */
export function BrandLockup({ brand, size = 'md', showLogo = true }) {
  const withLogo = showLogo && brand.logo;
  const large = size === 'lg';
  const size6 = withLogo ? (large ? 'size-6' : 'size-5') : (large ? 'size-11' : 'size-8');
  return (
    <>
      {withLogo ? <img src={brand.logo} alt={brand.name} className={cn('h-auto max-w-none shrink-0 brightness-0 dark:invert', large ? 'w-[170px]' : 'w-[130px]')} /> : null}
      {/* The app icon, light and dark (SeferDesign/brand); each is already a rounded square, so no radius of our own. */}
      <img src="/images/pm-light.svg" alt="pm" className={cn('shrink-0 dark:hidden', size6)} />
      <img src="/images/pm-dark.svg" alt="" aria-hidden="true" className={cn('hidden shrink-0 dark:block', size6)} />
    </>
  );
}

/** The mark on the sign-in, password and consent pages. */
export default function Brand({ href = '/' }) {
  const brand = useContext(BrandContext);
  return (
    <Link href={href} aria-label={brand.name ? `pm, ${brand.name}` : 'pm'} className="inline-flex items-center gap-2.5">
      <BrandLockup brand={brand} size="lg" />
    </Link>
  );
}
