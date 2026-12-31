'use client';

import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@seferdesign/ui';
import { providerInfo } from '../lib/providers.js';
import BrandIcon from './BrandIcon.js';

/** Picks the service to connect an account to; each opens its own page. */
export default function AddAccountMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="ghost"><Plus aria-hidden="true" /> Add account</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {Object.entries(providerInfo).map(([provider, info]) => (
          <DropdownMenuItem key={provider} asChild>
            <Link href={`/connections/accounts/new/${provider}`}><BrandIcon source={provider} />{info.label}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
