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
  for (let waited = 0; answer.status !== 'done'; waited += pollEvery) {
    if (waited >= giveUpAfter) throw new Error('No answer yet');
    await pause(pollEvery);
    answer = await fetcher(`/recommendations/${answer.id}`);
  }
  return answer.choice ? { choice: answer.choice, reason: answer.reason || '' } : null;
}

/** The recommendation for `key` ({ choice, reason } or null). One that failed or never came is asked for again next time. */
export function recommendation(fetcher, key, body) {
  if (!answers.has(key)) answers.set(key, ask(fetcher, body).catch(() => { answers.delete(key); return null; }));
  return answers.get(key);
}

export const asked = (key) => answers.has(key);
