'use client';

import { useState } from 'react';
import { RichSelect } from '@seferdesign/ui';

/** A RichSelect for a plain GET filter form: keeps its choice in a hidden field named `name`, so the form submits it as a select would. */
export default function FilterSelect({ name, defaultValue = '', options, 'aria-label': ariaLabel, className, compactValue }) {
  const [value, setValue] = useState(defaultValue);
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <RichSelect value={value} onValueChange={setValue} options={options} aria-label={ariaLabel} className={className} compactValue={compactValue} />
    </>
  );
}
