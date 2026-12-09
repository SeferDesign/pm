import Brand from '../../../components/Brand.js';
import Notice from '../../../components/Notice.js';
import OAuthConsent from '../../../components/OAuthConsent.js';
import { getApiData } from '../../../lib/api.js';

export const metadata = { title: 'Connect an App' };

// The standard OAuth authorization request parameters; anything else in the address is ignored.
const requestFields = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'scope', 'state', 'resource'];

function redirectDestination(value) {
  try {
    const url = new URL(value);
    // An app's own address (seferpm://...) has no host worth showing.
    return ['http:', 'https:'].includes(url.protocol) ? url.host : `the ${url.protocol}// app`;
  } catch {
    return '';
  }
}

export default async function AuthorizePage({ searchParams }) {
  const query = await searchParams;
  const request = Object.fromEntries(requestFields.filter((name) => typeof query?.[name] === 'string').map((name) => [name, query[name]]));
  const result = await getApiData(`/auth/oauth/authorization?${new URLSearchParams(request)}`);

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 p-4">
      <Brand classes="inline-flex w-[190px] items-center justify-center [&_img]:h-auto [&_img]:w-full" />
      {result.error ? (
        <Notice className="w-full max-w-[460px]" title="This connection request can't be completed">{result.error}</Notice>
      ) : (
        <OAuthConsent
          request={request}
          client={result.data.client}
          destination={redirectDestination(request.redirect_uri)}
          availableScopes={result.data.available_scopes}
          selectedScopes={result.data.selected_scopes}
        />
      )}
    </main>
  );
}
