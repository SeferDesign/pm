/**
 * Decision mode (Needs Me → Decide): what is waiting on you, one item at a time, as a loop. The queue is the Needs Me sections in order, flattened.
 * Deciding an item (done, snoozed, handled, opened to act on) takes it out; skipping moves it to the back, so the loop only ends when every item has
 * been decided; going back brings the last skipped one forward again. The Apple app's `DecisionQueue` does the same.
 */

/** The items of Needs Me's sections, in order, each with the section it came from: `{ ...item, section: 'agents', reason: 'Agents waiting on you' }`. */
export function decisionQueue(sections) {
  const seen = new Set();
  return (sections || []).flatMap((section) => (section.items || []).map((item) => ({ ...item, section: section.key, reason: section.title })))
    .filter((item) => !seen.has(item.key) && seen.add(item.key));
}

/** Skip: the one in front goes to the back. */
export const skipped = (queue) => (queue.length > 1 ? [...queue.slice(1), queue[0]] : queue);

/** Back: the one at the back comes to the front (undoes a skip). */
export const wentBack = (queue) => (queue.length > 1 ? [queue[queue.length - 1], ...queue.slice(0, -1)] : queue);

/** Decided: that item leaves the loop, wherever it is by now (an answer takes a moment to send, and you may have skipped on). */
export const decided = (queue, key) => queue && queue.filter((item) => item.key !== key);

/** The question a thread is waiting on, if it is: one that is working or done asks nothing. */
export const openQuestion = (thread) => (thread.question && thread.thread_id && !['working', 'settled'].includes(thread.status) ? thread.question : null);
