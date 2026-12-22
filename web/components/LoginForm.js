'use client';

import { browserApiBaseUrl } from '../lib/client-api.js';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { startAuthentication } from '@simplewebauthn/browser';
import { LoginForm as SignIn } from '@seferdesign/ui';
import Brand from './Brand.js';

async function post(path, body, failure) {
  const response = await fetch(`${browserApiBaseUrl}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || failure);
  return result;
}

/** The sign-in page is the shared one; this is how pm signs in. */
export default function LoginForm({ returnTo }) {
  const router = useRouter();

  function arrive() {
    router.replace(returnTo);
    router.refresh();
  }

  async function signIn({ email, password, code }) {
    try {
      await post('/auth/login', { email, password, otp_attempt: code }, 'Sign-in failed. Check your credentials and try again.');
    } catch (cause) {
      // fetch itself throws a TypeError: the server could not be reached.
      throw cause instanceof TypeError ? new Error('Authentication service is unavailable. Try again shortly.') : cause;
    }
    arrive();
  }

  async function signInWithPasskey() {
    const options = await post('/auth/passkeys/authentication/options', {}, 'Passkey sign-in is unavailable.');
    const credential = await startAuthentication({ optionsJSON: options.publicKey });
    await post('/auth/passkeys/authentication/verify', { challenge_id: options.challenge_id, credential }, 'Passkey sign-in failed. Try again.');
    arrive();
  }

  return <SignIn brand={<Brand />} Link={Link} onSubmit={signIn} onPasskey={signInWithPasskey} />;
}
