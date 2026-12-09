import ApiKeysSettings from '../../../../components/ApiKeysSettings.js';
import { getApiData } from '../../../../lib/api.js';
import Notice from '../../../../components/Notice.js';

export const metadata = { title: 'Account API Keys' };

export default async function ApiKeysPage() {
  const [result, grants] = await Promise.all([getApiData('/auth/api-keys'), getApiData('/auth/oauth/grants')]);
  if (result.error) {
    return <Notice title="API keys unavailable">{result.error}</Notice>;
  }
  return <ApiKeysSettings initialKeys={result.data || []} initialGrants={grants.data || []} />;
}
