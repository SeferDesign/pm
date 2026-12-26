/**
 * Decide's recommendation (SDC-335): asks the AI which of a card's choices it would take. One ask per card and state of it (skipping round
 * the loop does not ask again); nothing is said when there is no answer. The Apple app's `AppSession.recommendation`.
 */
const pollEvery = 2000;
const giveUpAfter = 90 * 1000;
const answers = new Map();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ask(fetcher, body) {
  let answer = await fetcher('/recommendations', { method: 'POST', body });
  // No id: the AI was not asked (the Mac helper is offline, or AI is switched off).
  if (answer.status === 'done' && !answer.id) throw new Error('Not asked');
  for (let waited = 0; answer.status !== 'done'; waited += pollEvery) {
    if (waited >= giveUpAfter) throw new Error('No answer yet');
    await pause(pollEvery);
    answer = await fetcher(`/recommendations/${answer.id}`);
  }
  return answer.choice ? { choice: answer.choice, reason: answer.reason || '' } : null;
}

/**
 * The recommendation for `key` ({ choice, reason } or null). One that failed, never came or could not be asked (no AI just now) is asked
 * for again next time.
 */
export function recommendation(fetcher, key, body) {
  if (!answers.has(key)) answers.set(key, ask(fetcher, body).catch(() => { answers.delete(key); return null; }));
  return answers.get(key);
}

/** The key of one ask: what its answer depends on (`about`) and the choices. Null when there is nothing to ask. */
export const recommendationKey = (about, request) => (request && request.choices.length > 1 ? JSON.stringify([about, request.choices]) : null);

export const asked = (key) => answers.has(key);
