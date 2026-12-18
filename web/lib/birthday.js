// Birthdays on your calendar (Google's own, or one you made): all-day events with "birthday" in the title. They are not part of the
// list of tasks and events; a small strip above it shows them, each with a Message button.

/** An all-day event with "birthday" in its title ("Jane Doe's birthday", "Birthday: Sam"). */
export const isBirthday = (event) => Boolean(event?.all_day) && /\bbirthday\b/i.test(event.title || '');

/** Whose birthday it is, from the title: "Jane Doe's birthday" and "Birthday: Jane Doe" are both "Jane Doe". Empty when it names no one. */
export function birthdayName(title) {
  return String(title || '')
    .replace(/\b(?:happy\s+)?birthday\b/gi, ' ')
    .replace(/['’]s\b/gi, ' ')
    .replace(/\p{Extended_Pictographic}|‍|️/gu, ' ')
    .replace(/^[\s:–—\-,!.()]+|[\s:–—\-,!.()]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The text a Message to them starts with: "Happy birthday, Jane!" (their first name), or "Happy birthday!" when the title names no one. */
export function birthdayMessage(title) {
  const first = birthdayName(title).split(' ')[0];
  return first ? `Happy birthday, ${first}!` : 'Happy birthday!';
}

/**
 * A link that opens Messages with the text filled in, to `phone` when it is known and else to no one yet (pick them there). The
 * `?&body=` form is the one iOS and macOS both read.
 */
export const birthdayMessageUrl = (title, phone = '') => `sms:${phone || ''}?&body=${encodeURIComponent(birthdayMessage(title))}`;

/** What the contact lookup is asked: the event's Google account and contact, and whose birthday it is. */
export const birthdayContactQuery = (event) => new URLSearchParams({ account: event.account || '', ...(event.birthday_contact && { contact: event.birthday_contact }), name: birthdayName(event.title) });
