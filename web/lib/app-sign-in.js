// A sign-in the Apple app started: it asks to come back to `/connect/app`, which the signed `state` carries through the provider.
// The app's sign-in sheet has no web session, so the callback hands the code straight to the app, which is signed in and finishes it
// with the API. Only the address is chosen from what is read here; the API still checks the state's signature.
export const appReturnPath = '/connect/app';

export function isAppSignIn(state) {
  try {
    const [payload] = String(state || '').split('.');
    return JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/'))).r === appReturnPath;
  } catch {
    return false;
  }
}

/** `seferpm://connect/<provider>?code=…&state=…`, with whatever else the provider sent back (an error, say). */
export const appCallbackUrl = (provider, searchParams) => `seferpm://connect/${encodeURIComponent(provider)}?${searchParams}`;
