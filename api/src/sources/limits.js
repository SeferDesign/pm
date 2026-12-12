/**
 * What a source read says when it stopped at its page limit with more still to read. A sync takes what it did not see to be
 * gone (closed, or no longer yours) and retires it, so a read cut short must fail, and keep the tasks it had, never pass as
 * complete.
 */
export function tooMany(what, limit) {
  return new Error(`${what} has more than ${limit} open items, more than pm reads at once. Follow fewer (only the ones assigned to you, or a smaller list) so none are dropped.`);
}
