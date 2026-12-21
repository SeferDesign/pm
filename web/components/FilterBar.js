import Link from 'next/link';
import { FilterBar as BrandFilterBar } from '@seferdesign/ui';

/**
 * The filter bar every list page shares (SDC-281), from the brand's UI package: a GET form that keeps its choices in the address. Here it
 * only gives Clear Next's `Link`, so Clear is a client navigation. See `@seferdesign/ui` for the props.
 */
export default function FilterBar(props) {
  return <BrandFilterBar Link={Link} {...props} />;
}
