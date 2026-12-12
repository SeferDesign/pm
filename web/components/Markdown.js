'use client';

import { createContext, useContext } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { PmTaskLink } from './TaskChip.js';

const isExternal = (href = '') => /^https?:\/\//.test(href);

// The line of the list item a checkbox is in, so ticking it can say which line of the text to change.
const ItemLine = createContext({ line: null, onToggle: null });

function Checkbox({ node: _node, ...props }) {
  const { line, onToggle } = useContext(ItemLine);
  if (props.type !== 'checkbox' || !onToggle || line === null) return <input {...props} disabled />;
  return <input {...props} disabled={false} readOnly={false} onChange={() => onToggle(line)} className="cursor-pointer" />;
}

const anchor = (href, children) => <a href={href} {...(isExternal(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>;

function componentsFor(onToggle, taskChips) {
  return {
    // Text from other systems may link anywhere: external links open in a new tab, and only web, mail and in-page links are kept.
    a({ href, children }) {
      if (!href || !/^(https?:|mailto:|#|\/)/.test(href)) return <span>{children}</span>;
      // A pasted link to a pm task becomes a chip (the page's own address is only known in the browser, so it decides there).
      if (taskChips) return <PmTaskLink href={href} anchor={anchor(href, children)} />;
      return anchor(href, children);
    },
    li({ node, children, className }) {
      const line = node?.position?.start?.line ?? null;
      return <li className={className}><ItemLine.Provider value={{ line, onToggle }}>{children}</ItemLine.Provider></li>;
    },
    input: (props) => <Checkbox {...props} />
  };
}

/**
 * Text written in Markdown by another system (an issue body, a ClickUp description, a note), shown formatted. Raw HTML in it
 * is never rendered: react-markdown leaves it out, so a description cannot inject anything into the page.
 *
 * With `onToggleCheckbox(line)` its checkboxes can be ticked: it gets the (1-based) line of the text the box is on, and
 * changes the text itself (see lib/checklist.js). Without it they only show.
 *
 * A pasted link to one of pm's own tasks (https://pm.example.com/tasks/51) shows as a chip: the task's state as a circle and its
 * title (`taskChips={false}` leaves it a link). Only a link's address counts, not its words: Linear rewrites those, and a link to anything
 * else stays a link.
 */
export default function Markdown({ children, className = '', onToggleCheckbox = null, taskChips = true }) {
  return (
    <div className={`markdown ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={componentsFor(onToggleCheckbox, taskChips)}>{String(children || '')}</ReactMarkdown>
    </div>
  );
}
