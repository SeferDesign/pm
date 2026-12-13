// Pictures that live in Linear's own storage (https://uploads.linear.app/...): pasted into an issue there, or re-hosted by Linear
// from an address pm wrote. Linear keeps them private, so an <img> pointing at one only shows for someone signed in to Linear in that
// browser, and not at all in the apps. pm fetches them for the signed-in person with the connected Linear account's token instead.
// Only that one host is read, with nothing but the Authorization header, and only pictures are passed on.
export const linearUploadsHost = 'uploads.linear.app';
export const linearImageLimits = { bytes: 15 * 1024 * 1024, redirects: 3 };

/** The address as a URL when it is an https address at Linear's file storage (no sign-in or port in it), else null. */
export function linearUploadUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return null;
  }
  const ok = url.protocol === 'https:' && url.hostname === linearUploadsHost && !url.username && !url.password && !url.port && url.pathname.length > 1;
  return ok ? url : null;
}

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

/**
 * The picture at `url` read with `authorization` (a header value, see sources/linear.js). Storage may hand the file on to a signed
 * address at another host: that is followed (https only, a real hostname, never with the token). Throws with `status` when it is
 * refused (401, 403 or 404, so another account can be tried), is not a picture (415) or is too large (413).
 */
export async function fetchLinearImage(url, authorization, { fetch = globalThis.fetch } = {}) {
  let target = url;
  for (let hop = 0; hop <= linearImageLimits.redirects; hop += 1) {
    const response = await fetch(target, {
      redirect: 'manual',
      headers: { Accept: 'image/*', ...(target.hostname === linearUploadsHost && { Authorization: authorization }) },
      signal: AbortSignal.timeout(20000)
    });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      let next;
      try {
        next = new URL(response.headers.get('location'), target);
      } catch {
        throw problem(502, 'Linear sent the picture somewhere that is not an address');
      }
      // Only a public https name: no address in numbers, no name without a dot (localhost, an internal host).
      if (next.protocol !== 'https:' || !next.hostname.includes('.') || /^[\d.]+$|:/.test(next.hostname) || next.username || next.password) throw problem(502, 'Linear sent the picture somewhere pm will not follow');
      target = next;
      continue;
    }
    if (!response.ok) throw problem(response.status, `Linear answered ${response.status} for this picture`);
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!type.startsWith('image/')) throw problem(415, 'That is not a picture');
    const declared = Number(response.headers.get('content-length'));
    if (declared > linearImageLimits.bytes) throw problem(413, 'That picture is too large to show here');
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > linearImageLimits.bytes) throw problem(413, 'That picture is too large to show here');
    return { type, data };
  }
  throw problem(502, 'Linear sent the picture around in circles');
}
