/**
 * What a source read says when it stopped at its page limit with more still to read. A sync takes what it did not see to be
 * gone (closed, or no longer yours) and retires it, so a read cut short must fail, and keep the tasks it had, never pass as
 * complete.
 */
export function tooMany(what, limit) {
  return new Error(`${what} has more than ${limit} open items, more than pm reads at once. Follow fewer (only the ones assigned to you, or a smaller list) so none are dropped.`);
}

/** `fn` over `items`, at most `limit` at a time, with the results in the order of `items`. The first failure rejects. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
