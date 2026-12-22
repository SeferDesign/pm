// What a person actually wrote in an email: without the earlier messages it quotes and without their signature (SDC-306). Plain-text mail has
// no structure for either, so these are the common shapes; when in doubt the text is kept.

// Where the quoted history starts. Gmail's and Apple Mail's "On … wrote:" often wraps onto a second line.
const attribution = /^on\b.{3,300}\bwrote\s*:$/i;
const separator = /^(-{2,} ?(original message|forwarded message) ?-{2,}|_{20,}|begin forwarded message:)$/i;
const headerLine = /^\*?(from|sent|date|to|cc|subject)\*? ?:/i;
// Sign-offs that end a message: everything from here on is the name and what hangs under it.
const signOff = /^(thanks|thank you|thanks so much|many thanks|thanks again|best|best regards|kind regards|warm regards|regards|cheers|sincerely|warmly|all the best|talk soon)\s*[,!.]?$/i;
const appFooter = /^(sent from my \w+|sent from (mail|outlook|yahoo).*|get outlook for \w+.*)$/i;
const disclaimer = /^(confidentiality (notice|statement)|this (e-?mail|message)( and any attachments)? (is|are|may be|may contain) (confidential|intended))/i;
const contact = /(\+?\d[\d ().-]{7,}\d|https?:\/\/|www\.|[\w.+-]+@[\w-]+\.\w+)/i;

/** The index of the first line that belongs to an earlier message, or the number of lines. */
function quoteStart(lines) {
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at].trim();
    if (!line) continue;
    if (separator.test(line)) return at;
    if (attribution.test(line) || (/^on\b/i.test(line) && attribution.test(`${line} ${(lines[at + 1] || '').trim()}`))) return at;
    // Outlook repeats the headers: "From: …" followed closely by "Sent:", "To:" or "Subject:". A lone "From:" line is just text.
    if (/^\*?from\*? ?:/i.test(line) && lines.slice(at + 1, at + 5).filter((next) => headerLine.test(next.trim())).length >= 2) return at;
  }
  return lines.length;
}

/** The index where the signature starts, or the number of lines. `name` is the sender's, which starts many signatures with no sign-off. */
function signatureStart(lines, name) {
  const filled = (from) => lines.slice(from).filter((line) => line.trim());
  const names = [name, String(name || '').split(/\s+/)[0]].filter((part) => part && part.length > 1 && !part.includes('@')).map((part) => part.toLowerCase());
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at].trim();
    if (lines[at].replace(/\r$/, '') === '-- ' || line === '--' || appFooter.test(line) || disclaimer.test(line)) return at;
    const after = filled(at + 1);
    // A sign-off counts when only a short block follows it: not when the message goes on.
    if (signOff.test(line) && after.length <= 10 && after.every((next) => next.trim().length <= 100 && !next.trim().endsWith('?'))) return at;
    // The sender's name on a line of its own, followed by a few short lines with a number, an address or a link.
    if (names.includes(line.toLowerCase().replace(/[,|].*$/, '').trim()) && after.length && after.length <= 8 && after.every((next) => next.trim().length <= 100) && after.some((next) => contact.test(next))) return at;
  }
  return lines.length;
}

/**
 * The new part of a message: no quoted lines, no earlier messages, no signature. A forward with nothing written above it keeps what was
 * forwarded, and a message that would be left empty keeps its text. `name` is the sender's. Cut at `limit` characters.
 */
export function freshText(text, { limit = 700, name } = {}) {
  const all = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let lines = all.slice(0, quoteStart(all));
  if (!lines.some((line) => line.trim())) {
    // Nothing above the separator: a bare forward. Its headers are dropped and its text kept.
    const rest = all.slice(quoteStart(all) + 1);
    let at = 0;
    while (at < rest.length && (!rest[at].trim() || headerLine.test(rest[at].trim()))) at += 1;
    lines = /forwarded/i.test(all[quoteStart(all)] || '') ? rest.slice(at, at + quoteStart(rest.slice(at))) : [];
  }
  const own = lines.filter((line) => !line.trimStart().startsWith('>'));
  const signed = own.slice(0, signatureStart(own, name));
  const kept = (signed.some((line) => line.trim()) ? signed : own).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return kept.length > limit ? `${kept.slice(0, limit).replace(/\s+\S*$/, '')}…` : kept;
}
