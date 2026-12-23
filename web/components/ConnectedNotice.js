import { providerInfo } from '../lib/providers.js';
import Notice from './Notice.js';

/** What a sign-in came back with: `connected` ("provider:login"), or why it did not finish. */
export default function ConnectedNotice({ connected, error }) {
  const [provider, login] = (connected || '').split(':');
  return (
    <>
      {error ? <Notice title="Sign-in did not finish">{error}</Notice> : null}
      {connected ? <p role="status" className="text-sm text-success">Connected {providerInfo[provider]?.label} {login}.</p> : null}
    </>
  );
}
