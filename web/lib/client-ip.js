/**
 * The address of the person a request came from, as the proxy in front of this server (Caddy, or nginx in development) says.
 * That proxy sets X-Forwarded-For itself, so its entry is the last one; anything an outsider put before it is ignored.
 * Null when the request did not come through a proxy.
 */
export function clientAddress(headers) {
  const forwarded = headers.get('x-forwarded-for')?.split(',').map((entry) => entry.trim()).filter(Boolean).at(-1);
  const address = forwarded || headers.get('x-real-ip')?.trim();
  // Something that is not an IP address (a name, a header stuffed with text) is not passed on.
  return address && /^[0-9a-fA-F:.]{2,45}$/.test(address) ? address : null;
}
