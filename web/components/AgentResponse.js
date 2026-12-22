import { Bot, ExternalLink } from 'lucide-react';
import { sourceLabels, timeAgo } from '../lib/format.js';
import LazyMarkdown from './LazyMarkdown.js';

/**
 * The AI's answer to a research or design that waits to be read, in Decide (SDC-312): what it was asked about (the task's description,
 * and your question when it answers a reply), then everything it said.
 */
export default function AgentResponse({ response, body, source }) {
  const what = response.action === 'design' ? 'design work' : 'research';
  return (
    <div className="grid min-w-0 gap-3" data-testid="agent-response">
      {body ? (
        <details className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
          <summary className="cursor-pointer text-muted-foreground">The task</summary>
          <div className="mt-2 max-h-48 overflow-y-auto"><LazyMarkdown taskChips={false}>{body}</LazyMarkdown></div>
        </details>
      ) : null}
      {response.asked ? (
        <div className="grid gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">You asked</h3>
          <p className="whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-sm">{response.asked}</p>
        </div>
      ) : null}
      <section className="grid min-w-0 gap-2 rounded-lg border border-border bg-card p-3 text-card-foreground" aria-label="The AI's response">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <Bot className="size-4 text-info" aria-hidden="true" />
          <span className="font-medium text-foreground">{response.reply ? 'The AI replied' : `The AI finished its ${what}`}</span>
          {response.finished_at ? <span>{timeAgo(response.finished_at)}</span> : null}
          {response.url ? (
            <a href={response.url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 underline underline-offset-4">
              Open at {sourceLabels[source] || source}<ExternalLink className="size-3" aria-hidden="true" />
            </a>
          ) : null}
        </div>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it scrolls, so the keyboard must be able to reach it */}
        <div tabIndex={0} role="region" aria-label="Full response" className="max-h-[45vh] min-w-0 overflow-y-auto text-sm"><LazyMarkdown taskChips={false}>{response.text}</LazyMarkdown></div>
      </section>
    </div>
  );
}
