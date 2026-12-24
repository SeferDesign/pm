// The machines `pm agent` runs on. There is the Mac, which does everything, and optionally a standby (`pm agent --standby`, an
// always-on box) which takes only the AI's work, and only while the Mac is offline. A standby needs no repositories and no files of
// yours: just Claude Code, signed in.
import { agentOnlineSeconds } from './routes/inputs.js';
import { seenWriteMs } from './launch-wait.js';

/** The launches a standby may run: they read nothing from the Mac. */
export const aiActions = ['ai', 'plan', 'research', 'design'];
/** How long an agent has to be unheard of before the AI work it was running is given to the other one. A plan or a question holds up its agent for up to four minutes. */
export const abandonedSeconds = 5 * 60;

const secondsSince = (at) => (at ? (Date.now() - Date.parse(at)) / 1000 : null);
const online = (at) => at !== null && at !== undefined && secondsSince(at) < agentOnlineSeconds;

export function createAgentHosts(store) {
  const written = new Map();

  /** `online`, `host` and `seen_at` are the Mac's. `ai_online`: something can do the AI's work now. */
  async function status() {
    const [seenAt, host, standbySeenAt, standbyHost] = await Promise.all(['agent_seen_at', 'agent_host', 'agent_standby_seen_at', 'agent_standby_host'].map((key) => store.getSetting(key)));
    const mac = online(seenAt);
    const standby = standbySeenAt ? { seen_at: standbySeenAt, online: online(standbySeenAt), host: standbyHost } : null;
    return { seen_at: seenAt, online: mac, host, standby, ai_online: mac || Boolean(standby?.online) };
  }

  /** Notes that an agent asked for work, writing only what is due: "online" needs a time that is fresh within a minute, no fresher. */
  async function seen({ host, standby }) {
    const prefix = standby ? 'agent_standby' : 'agent';
    const last = written.get(prefix) ?? { at: 0, host: null };
    const due = Date.now() - last.at >= seenWriteMs;
    const moved = Boolean(host) && host !== last.host;
    written.set(prefix, { at: due ? Date.now() : last.at, host: moved ? host : last.host });
    await Promise.all([due && store.setSetting(`${prefix}_seen_at`, new Date().toISOString()), moved && store.setSetting(`${prefix}_host`, host)]);
  }

  /** What an agent may claim now: nothing for a standby while the Mac is around, and the other's AI work once it has gone quiet. */
  async function claimable({ standby }) {
    const [macSeen, standbySeen] = await Promise.all([store.getSetting('agent_seen_at'), store.getSetting('agent_standby_seen_at')]);
    // A Mac busy answering a plan or a question does not ask for work meanwhile, but it is not away.
    if (standby && (online(macSeen) || await store.macBusy(abandonedSeconds))) return null;
    const otherSeen = standby ? macSeen : standbySeen;
    const quiet = otherSeen ? secondsSince(otherSeen) >= abandonedSeconds : false;
    return { actions: standby ? aiActions : null, takeOver: quiet ? aiActions : null };
  }

  return { status, seen, claimable };
}
