// Reading an email (SDC-255): who it is from, who it went to, who was copied, and when. Pure, so the Needs Me rows, the window and Decide agree.
import { formatMoment } from './format.js';

/** "Dana Lee" for `{ name, email }`, or the address when there is no name. */
export const addressName = (address) => address.name || address.email;

/** `{ name, email }` as it reads in a header: "Dana Lee <dana@example.com>". */
export const addressFull = (address) => (address.name && address.name !== address.email ? `${address.name} <${address.email}>` : address.email);

/** A list of addresses as "Dana Lee, sam@example.com". */
export const addressNames = (list) => (list || []).map(addressName).join(', ');

/**
 * When a message was written (its Date header, else when Gmail got it) and, when Gmail got it a different time (two minutes apart or more),
 * when it arrived: `{ sent, received }` as text (`received` null when there is nothing to add).
 */
export function emailTimes(message, now = new Date()) {
  const written = message.sent_at || message.at;
  const arrived = message.at && message.sent_at && Math.abs(Date.parse(message.at) - Date.parse(message.sent_at)) >= 120_000 ? message.at : null;
  return { sent: written ? formatMoment(written, now) : null, received: arrived ? formatMoment(arrived, now) : null };
}

/** How many people a conversation involves besides you: everyone who wrote, was addressed or was copied, by address. */
export function participants(messages, self) {
  const seen = new Map();
  for (const message of messages || []) {
    for (const address of [{ name: message.from_name, email: message.from_email }, ...(message.to || []), ...(message.cc || [])]) {
      const key = String(address.email || '').toLowerCase();
      if (key && key !== String(self || '').toLowerCase() && !seen.has(key)) seen.set(key, address);
    }
  }
  return [...seen.values()];
}
