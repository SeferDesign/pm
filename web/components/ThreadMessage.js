'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { MessageSquare, Send, Slash } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { sendThreadMessage } from '../lib/launch.js';
import { matchSkills, skillToken, applySkill } from '../lib/skills.js';
import { cn } from '../lib/utils.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Kbd } from './ui/kbd.js';
import { Textarea } from './ui/textarea.js';

/**
 * A button that writes to an agent thread that is already open, from the task's page. Type whatever you like; a `/` starts the name of a
 * skill, suggested from the ones on your Mac as in Claude Code (arrows and Enter or Tab choose, Esc closes), and the Skills button puts
 * that `/` in for you. Control or Command with Enter sends. The text goes to the thread as typed.
 */
export default function ThreadMessage({ taskId, threadId, label }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" onClick={() => setOpen(true)} title="Message the agent" aria-label="Message the agent">
        <MessageSquare aria-hidden="true" />
      </Button>
      {open ? <MessageDialog taskId={taskId} threadId={threadId} label={label} onOpenChange={setOpen} /> : null}
    </>
  );
}

function MessageDialog({ taskId, threadId, label, onOpenChange }) {
  const listId = useId();
  const field = useRef(null);
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [skills, setSkills] = useState(null);
  const [active, setActive] = useState(0);
  // Esc closes the suggestions without touching what was typed, until the next character.
  const [dismissed, setDismissed] = useState(false);
  // Wait for the agent to finish its turn, and show what it replied.
  const [waitForReply, setWaitForReply] = useState(false);

  useEffect(() => {
    let live = true;
    apiFetch('/agent/skills').then((data) => live && setSkills(data.skills || [])).catch(() => live && setSkills([]));
    return () => { live = false; };
  }, []);

  const token = useMemo(() => skillToken(text, caret), [text, caret]);
  const suggestions = useMemo(() => (token && skills ? matchSkills(skills, token.query) : []), [token, skills]);
  const showing = Boolean(token) && !dismissed && suggestions.length > 0;
  const current = Math.min(active, suggestions.length - 1);

  function edit(next, position) {
    setText(next);
    setCaret(position);
    setActive(0);
    setDismissed(false);
  }

  function choose(skill) {
    const used = applySkill(text, token, skill);
    edit(used.text, used.caret);
    // The caret moves once React has put the new text in the box.
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(used.caret, used.caret); });
  }

  // The simpler way in: put a slash at the caret, and the suggestions open.
  function startSkill() {
    const box = field.current;
    const at = box ? box.selectionStart : text.length;
    const before = text.slice(0, at);
    const slash = before && !/\s$/.test(before) ? ' /' : '/';
    const next = `${before}${slash}${text.slice(at)}`;
    edit(next, before.length + slash.length);
    requestAnimationFrame(() => { box?.focus(); box?.setSelectionRange(before.length + slash.length, before.length + slash.length); });
  }

  const ready = Boolean(text.trim());
  function send() {
    if (!ready) return;
    onOpenChange(false);
    sendThreadMessage({ taskId, threadId, text: text.trim(), waitForReply, label });
  }

  function onKeyDown(event) {
    if (showing) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((index) => (event.key === 'ArrowDown' ? Math.min(index + 1, suggestions.length - 1) : Math.max(index - 1, 0)));
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        event.preventDefault();
        choose(suggestions[current]);
        return;
      }
      if (event.key === 'Escape') {
        // Only the suggestions close, not the dialog.
        event.preventDefault();
        event.stopPropagation();
        setDismissed(true);
        return;
      }
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      send();
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Message the agent</DialogTitle>
        <DialogDescription>
          {label ? `${label}. ` : ''}It goes to the thread as it is: a busy agent takes it as its next turn, and one waiting on a question as the answer.
        </DialogDescription>
        <div>
          <Textarea
            ref={field}
            value={text}
            rows={7}
            autoFocus
            aria-label="Message"
            placeholder="Type a message. Start with / to use a skill."
            role="combobox"
            aria-expanded={showing}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showing ? `${listId}-${current}` : undefined}
            onChange={(event) => edit(event.target.value, event.target.selectionStart)}
            onSelect={(event) => setCaret(event.target.selectionStart)}
            onKeyDown={onKeyDown}
          />
          {showing ? (
            <ul id={listId} role="listbox" aria-label="Skills" className="mt-1 max-h-52 overflow-auto rounded-md border border-border bg-popover py-1 text-sm text-popover-foreground shadow-md">
              {suggestions.map((skill, index) => (
                <li key={skill.name} id={`${listId}-${index}`} role="option" aria-selected={index === current}
                  className={cn('grid cursor-pointer gap-0.5 px-3 py-1.5', index === current && 'bg-accent text-accent-foreground')}
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(event) => { event.preventDefault(); choose(skill); }}>
                  <span className="font-medium">/{skill.name}</span>
                  {skill.description ? <span className="line-clamp-1 text-xs text-muted-foreground">{skill.description}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        {skills && !skills.length ? (
          <p className="text-xs text-muted-foreground">No skills to suggest yet: pm agent lists the ones on your Mac a minute after it starts. You can still type /name yourself.</p>
        ) : null}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={waitForReply} onChange={(event) => setWaitForReply(event.target.checked)} />
          <span>
            Wait for the reply
            <span className="block text-xs text-muted-foreground">pm shows what the agent says when it has finished its turn, while pm agent keeps running on your Mac.</span>
          </span>
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" onClick={startSkill} disabled={skills ? !skills.length : false} title="Pick a skill to run">
            <Slash aria-hidden="true" />Skills
          </Button>
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:inline-flex"><Kbd>⌘</Kbd><Kbd>↵</Kbd> to send</span>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="button" onClick={send} disabled={!ready}><Send aria-hidden="true" />Send</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
