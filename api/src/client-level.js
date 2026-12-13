// How far the clients (the `pm` command and the Apple app, which are installed by hand and can lag behind the server) can be
// out of step with this API.
//
// - `apiLevel` goes up when a change would make a client that has not been updated work less well (a new field a screen needs, a
//   changed answer). Clients that are behind are told an update is available. Bump it in the same pull request that updates
//   `clientLevel` in cli/src/api.rs and `APIClient.clientLevel` in apple/PM/Core/APIClient.swift, and contracts/client-level.json:
//   a test in each of the three fails until they agree.
// - `minClientLevel` goes up when an old client would do harm (write the wrong thing, or misread an answer): the server then refuses
//   it with 426 and says to update. Raise it rarely, and only after `apiLevel` has been out for a while.
//
// A request that does not say its level (the web app, the MCP server, a script) is never refused.
export const apiLevel = 1;
export const minClientLevel = 1;

export const clientLevelHeader = 'x-pm-client-level';

/** Tells every /v1 answer which levels this server has, and turns away a client older than the minimum. */
export function clientLevelMiddleware(req, res, next) {
  res.set({ 'X-PM-API-Level': String(apiLevel), 'X-PM-Min-Client-Level': String(minClientLevel) });
  const level = Number.parseInt(req.get(clientLevelHeader) ?? '', 10);
  if (Number.isFinite(level) && level < minClientLevel) {
    return res.status(426).json({
      error: 'This pm is too old for this server. Update it (the pm command: npm run cli:install, then pm agent install; the Mac and iPhone app: install the latest build).',
      code: 'update_required', client_level: level, min_client_level: minClientLevel, api_level: apiLevel
    });
  }
  return next();
}
