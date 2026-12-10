import ApiKeysSettings from '../../../../components/ApiKeysSettings.js';
import { getApiData } from '../../../../lib/api.js';
import Notice from '../../../../components/Notice.js';

export const metadata = { title: 'Account API Keys' };

export default async function ApiKeysPage() {
  const [result, grants, session] = await Promise.all([getApiData('/auth/api-keys'), getApiData('/auth/oauth/grants'), getApiData('/session')]);
  if (result.error) {
    return <Notice title="API keys unavailable">{result.error}</Notice>;
  }
  return <ApiKeysSettings initialKeys={result.data || []} initialGrants={grants.data || []} mcpUrl={session.data?.mcp_url || null} />;
}
