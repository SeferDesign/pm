// Which client an email is for (SDC-255), worked out from who is on it, so a task made from it can start on that client. In order of how sure it is:
//   1. an address Biz lists for a client (a connected Biz client, tied to a pm client): "Biz lists dana@acme.example for Acme";
//   2. an address that was on an email already connected to a task of a client;
//   3. the same two by domain (acme.example), except mail providers that everyone shares (gmail.com and the like);
//   4. a domain that is the client's name (acme.example for "Acme Co.").
// Nothing here writes anything. A person who is not sure can change the client in the form.

/** Mail providers many unrelated people share: their domain says nothing about the client. */
const sharedDomains = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com',
  'proton.me', 'protonmail.com', 'pm.me', 'hey.com', 'fastmail.com', 'gmx.com', 'zoho.com', 'mail.com', 'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'bigpond.com', 'optusnet.com.au'
]);
/** Second-level labels that belong to the country ending (acme.co.uk is Acme, not "co"). */
const secondLevel = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac']);
const companyWords = /\b(co|company|inc|incorporated|llc|ltd|limited|corp|corporation|pty|gmbh|group|the)\b/g;

export const addressOf = (value) => String(value || '').trim().toLowerCase();
export const domainOf = (address) => {
  const found = addressOf(address).match(/@([^@\s>]+)$/);
  return found ? found[1] : null;
};
/** The name part of a domain ("acme" for mail.acme.co.uk). */
export function brandOf(domain) {
  const labels = String(domain || '').split('.').filter(Boolean);
  if (labels.length < 2) return null;
  const tld = labels.length >= 3 && secondLevel.has(labels[labels.length - 2]) && labels[labels.length - 1].length === 2 ? 3 : 2;
  return labels[labels.length - tld] || null;
}
const squash = (text) => String(text || '').toLowerCase().replace(/&/g, ' and ').replace(companyWords, ' ').replace(/\band\b/g, ' ').replace(/[^a-z0-9]/g, '');

/** Every address in a field Biz might send as one address, a list, or contacts: lowercase, once each. */
export function bizAddresses(bizClient) {
  const values = [bizClient.email, bizClient.billing_email, ...(Array.isArray(bizClient.emails) ? bizClient.emails : []), ...(Array.isArray(bizClient.contacts) ? bizClient.contacts.map((contact) => contact?.email) : [])];
  return [...new Set(values.flatMap((value) => String(value || '').split(/[,;\s]+/)).map(addressOf).filter((value) => /^[^@\s]+@[^@\s]+$/.test(value)))];
}

/** The people on a conversation besides you: lowercase addresses (with the name seen for each), in the order they appear. */
export function peopleOf(messages, self) {
  const mine = addressOf(self);
  const seen = new Map();
  for (const message of messages || []) {
    for (const address of [{ name: message.from_name, email: message.from_email }, ...(message.to || []), ...(message.cc || [])]) {
      const email = addressOf(address.email);
      if (email && email !== mine && !seen.has(email)) seen.set(email, address.name && address.name !== address.email ? address.name : null);
    }
  }
  return [...seen].map(([email, name]) => ({ email, name }));
}

const WEIGHT = { bizAddress: 100, historyAddress: 80, bizDomain: 60, historyDomain: 50, name: 30 };

/**
 * The clients an email may be for, best first: `[{ client, reason, how, score }]`. `people` is peopleOf(); `clients` the pm clients that can take a task;
 * `biz` Biz's clients as `{ id, name, … }` (any of email, billing_email, emails, contacts); `history` is store.listEmailClientHistory().
 */
export function suggestClients({ people, clients, biz = [], history = [] }) {
  const found = new Map();
  const add = (client, how, reason) => {
    const entry = found.get(client.id) || { client, score: 0, best: 0, how: null, reason: null };
    entry.score += WEIGHT[how];
    if (WEIGHT[how] > entry.best) Object.assign(entry, { best: WEIGHT[how], how, reason });
    found.set(client.id, entry);
  };
  const byId = new Map(clients.map((client) => [client.id, client]));
  const bizByClient = new Map(biz.map((item) => [String(item.id), item]));
  for (const { email } of people) {
    const domain = domainOf(email);
    const shared = !domain || sharedDomains.has(domain);
    for (const client of clients) {
      const bizClient = client.biz_client_id ? bizByClient.get(String(client.biz_client_id)) : null;
      if (bizClient) {
        const listed = bizAddresses(bizClient);
        if (listed.includes(email)) add(client, 'bizAddress', `Biz lists ${email} for ${client.name}`);
        else if (!shared) {
          const same = listed.find((address) => domainOf(address) === domain);
          if (same) add(client, 'bizDomain', `${client.name} in Biz uses @${domain} (${same})`);
        }
      }
      // A client's name that is the domain: harborpine.example is Harbor & Pine Co.
      const brand = shared ? null : squash(brandOf(domain));
      const names = [squash(client.name), squash(client.slug)].filter((name) => name.length >= 4);
      if (brand && brand.length >= 4 && names.some((name) => name === brand || (brand.length >= 5 && (name.startsWith(brand) || brand.startsWith(name))))) add(client, 'name', `@${domain} looks like ${client.name}`);
    }
    for (const row of history) {
      const client = byId.get(row.client_id);
      if (!client) continue;
      if ((row.people || []).includes(email)) add(client, 'historyAddress', `You linked an email with ${email} to a ${client.name} task`);
      else if (!shared && (row.people || []).some((other) => domainOf(other) === domain)) add(client, 'historyDomain', `You linked an email from @${domain} to a ${client.name} task`);
    }
  }
  return [...found.values()].sort((left, right) => right.score - left.score || right.best - left.best || left.client.name.localeCompare(right.client.name))
    .map(({ client, reason, how, score }) => ({ client, reason, how, score }));
}
