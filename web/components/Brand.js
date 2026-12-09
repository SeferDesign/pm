import Link from 'next/link';

/** pm's mark on the sign-in and consent pages. */
export default function Brand({ href = '/', classes = '' }) {
  return (
    <Link className={`inline-flex items-center gap-2 text-2xl font-semibold tracking-tight ${classes}`} href={href}>
      <span className="grid size-9 place-items-center rounded-lg bg-foreground text-background">pm</span>
    </Link>
  );
}
