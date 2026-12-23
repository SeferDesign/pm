import BrandIcon from './BrandIcon.js';

/** An account's picture with its service's logo on the corner, or the logo alone. */
export default function AccountMark({ account }) {
  if (!account.avatar_url) return <BrandIcon source={account.provider} className="size-6" />;
  return (
    <span className="relative block size-8">
      <img src={account.avatar_url} alt="" className="size-8 rounded-full" />
      <span className="absolute -right-1 -bottom-1 rounded-full border border-border bg-card p-0.5"><BrandIcon source={account.provider} className="size-3" /></span>
    </span>
  );
}
