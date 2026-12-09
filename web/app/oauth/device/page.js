import Brand from '../../../components/Brand.js';
import DeviceConsent from '../../../components/DeviceConsent.js';
import Notice from '../../../components/Notice.js';
import { Button } from '../../../components/ui/button.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card.js';
import { Input } from '../../../components/ui/input.js';
import { getApiData } from '../../../lib/api.js';

export const metadata = { title: 'Connect a Device' };

function CodeForm() {
  return (
    <Card className="w-full max-w-[460px]">
      <CardHeader>
        <CardTitle>Connect a device</CardTitle>
        <CardDescription>Enter the code your terminal is showing, for example when you ran <code>pm login --device</code>.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4" action="/oauth/device" method="get">
          <label className="form-field">
            <span className="form-label">Code</span>
            <Input className="font-mono uppercase tracking-widest" name="user_code" type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX" maxLength={12} autoFocus required />
          </label>
          <Button type="submit">Continue</Button>
        </form>
      </CardContent>
    </Card>
  );
}

export default async function DevicePage({ searchParams }) {
  const query = await searchParams;
  const userCode = typeof query?.user_code === 'string' ? query.user_code.trim() : '';
  const result = userCode ? await getApiData(`/auth/oauth/device?${new URLSearchParams({ user_code: userCode })}`) : null;

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 p-4">
      <Brand classes="inline-flex w-[190px] items-center justify-center [&_img]:h-auto [&_img]:w-full" />
      {!userCode && <CodeForm />}
      {userCode && result.error && (
        <>
          <Notice className="w-full max-w-[460px]" title="This code can't be used">{result.error}</Notice>
          <CodeForm />
        </>
      )}
      {userCode && !result.error && (
        <DeviceConsent
          userCode={result.data.user_code}
          client={result.data.client}
          availableScopes={result.data.available_scopes}
          selectedScopes={result.data.selected_scopes}
        />
      )}
    </main>
  );
}
