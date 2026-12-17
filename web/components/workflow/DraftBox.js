'use client';

import { Sparkles } from 'lucide-react';
import CopyButton from '../CopyButton.js';
import { Button } from '../ui/button.js';
import { Input } from '../ui/input.js';
import { Spinner } from '../ui/spinner.js';
import { Textarea } from '../ui/textarea.js';
import { useDraft } from './useDraft.js';

/**
 * A text AI drafts and you edit: "Draft with AI" asks a Workflow's draft route (`path`, with `body`), the answer fills the box, and the
 * box stays yours (nothing is saved or sent from here: `children` are the buttons that use the text, beside Copy). `subject` shows a subject
 * line above the text (an email). `value` and `onChange` own the text, `subjectValue` and `onSubjectChange` the subject.
 */
export default function DraftBox({ label, path, body, value, onChange, subject = false, subjectValue = '', onSubjectChange, buttonLabel = 'Draft with AI', rows = 10, children }) {
  const { state, ask } = useDraft();
  async function draft() {
    const made = await ask(path, body);
    if (!made) return;
    onChange(made.body);
    if (subject) onSubjectChange?.(made.subject);
  }
  const copy = subject && subjectValue ? `Subject: ${subjectValue}\n\n${value}` : value;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="form-label">{label}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={draft} disabled={state.phase === 'asking'}>
            {state.phase === 'asking' ? <Spinner /> : <Sparkles aria-hidden="true" />} {state.phase === 'asking' ? 'Drafting…' : value ? 'Draft again' : buttonLabel}
          </Button>
          {value.trim() ? <CopyButton text={copy} label="Copy" /> : null}
          {children}
        </div>
      </div>
      {subject ? <Input aria-label={`${label}: subject`} value={subjectValue} onChange={(event) => onSubjectChange?.(event.target.value)} placeholder="Subject" maxLength={200} /> : null}
      <Textarea aria-label={label} rows={rows} value={value} onChange={(event) => onChange(event.target.value)} className="leading-relaxed" placeholder="Write it yourself, or let AI draft it from the notes." />
      {state.phase === 'failed' ? <p className="text-sm text-danger" role="alert">{state.problem}</p> : null}
    </div>
  );
}
