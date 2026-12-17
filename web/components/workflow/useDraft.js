'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../lib/client-api.js';

const pollEvery = 2000;
const giveUpAfter = 4 * 60 * 1000;

/**
 * Asks for an AI draft and waits for it: `ask(path, body)` posts to a Workflow's draft route (which answers `{ id }`), then reads
 * `/workflows/drafts/:id` every couple of seconds until pm agent has answered, said no, or four minutes have gone. `state` is
 * `{ phase: 'idle' | 'asking' | 'done' | 'failed', draft: { subject, body } | null, problem }`. `ask` resolves to the draft (or null).
 */
export function useDraft() {
  const [state, setState] = useState({ phase: 'idle', draft: null, problem: null });
  const token = useRef(0);
  useEffect(() => () => { token.current = -1; }, []);

  const ask = useCallback(async (path, body = {}) => {
    const mine = token.current + 1;
    token.current = mine;
    const live = () => token.current === mine;
    setState({ phase: 'asking', draft: null, problem: null });
    const fail = (problem) => { if (live()) setState({ phase: 'failed', draft: null, problem }); return null; };
    try {
      const asked = await apiFetch(path, { method: 'POST', body });
      const started = Date.now();
      for (;;) {
        await new Promise((resolve) => { setTimeout(resolve, pollEvery); });
        if (!live()) return null;
        const answer = await apiFetch(`/workflows/drafts/${asked.id}`);
        if (!live()) return null;
        if (answer.status === 'done') { setState({ phase: 'done', draft: answer.draft, problem: null }); return answer.draft; }
        if (answer.status === 'failed' || answer.status === 'expired') return fail(answer.message || 'AI could not answer');
        if (Date.now() - started > giveUpAfter) return fail('AI has not answered in four minutes. Is pm agent running on your Mac?');
      }
    } catch (failure) {
      return fail(failure.message);
    }
  }, []);

  return { state, ask };
}
