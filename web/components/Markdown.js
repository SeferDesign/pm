'use client';

import { createContext, useContext } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isImageUrl } from '../lib/images.js';
import ImageThumb from './ImageThumb.js';
import remarkAlerts from '../lib/markdown-alerts.js';
import remarkLineBreaks from '../lib/markdown-breaks.js';
import CopyButton from './CopyButton.js';
import { PmTaskLink } from './TaskChip.js';

const isExternal = (href = '') => /^https?:\/\//.test(href);

// react-markdown empties addresses of schemes it does not know, and `message:` (a link to an email in Mail) is one.
const urlTransform = (url) => (url.startsWith('message://') ? url : defaultUrlTransform(url));

// The line of the list item a checkbox is in, so ticking it can say which line of the text to change.
const ItemLine = createContext({ line: null, onToggle: null });

function Checkbox({ node: _node, ...props }) {
  const { line, onToggle } = useContext(ItemLine);
  if (props.type !== 'checkbox' || !onToggle || line === null) return <input {...props} disabled />;
  return <input {...props} disabled={false} readOnly={false} onChange={() => onToggle(line)} className="cursor-pointer" />;
}

const anchor = (href, children) => <a href={href} {...(isExternal(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>;

// The plain text of a parsed (hast) element, for the code a block's button copies.
const textOf = (node) => (node?.type === 'text' ? node.value : (node?.children || []).map(textOf).join(''));

// A fenced block: its language (when it has one) at the top right, and a button to copy the code, which shows on hover and focus.
function CodeBlock({ node, children }) {
  const code = node?.children?.find((child) => child.tagName === 'code');
  const language = [].concat(code?.properties?.className || []).map(String).find((name) => name.startsWith('language-'))?.slice(9);
  return (
    <div className="md-code group">
      <pre>{children}</pre>
      <div className="md-code-tools">
        {language ? <span className="md-code-language">{language}</span> : null}
        <span className="md-code-copy"><CopyButton text={textOf(code).replace(/\n$/, '')} label="Copy the code" iconOnly /></span>
      </div>
    </div>
  );
}

function componentsFor(onToggle, taskChips) {
  return {
    // Text from other systems may link anywhere: external links open in a new tab, and only web, mail, Apple Mail message and in-page links are kept.
    a({ href, children }) {
      // A bare picture address (its own words are the address) is the picture; a link with words of its own stays a link.
      if (isImageUrl(href) && typeof children === 'string' && children === href) return <ImageThumb src={href} />;
      if (!href || !/^(https?:|mailto:|message:|#|\/)/.test(href)) return <span>{children}</span>;
      // A pasted link to a pm task becomes a chip (the page's own address is only known in the browser, so it decides there).
      if (taskChips) return <PmTaskLink href={href} anchor={anchor(href, children)} />;
      return anchor(href, children);
    },
    // Pictures are thumbnails that open in a lightbox. Only web addresses load: anything else is left out, as in a link.
    img({ src, alt }) {
      if (!src) return <span className="text-muted-foreground">{alt || 'Picture'}</span>;
      if (!/^https?:\/\//i.test(src)) return alt ? <span>{alt}</span> : null;
      return <ImageThumb src={src} alt={alt} />;
    },
    // A table scrolls sideways inside its own rounded box when it is wider than the text.
    table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
    pre: CodeBlock,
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
 * Tables (GitHub's pipe tables, with their column alignment) show in a box that scrolls sideways when wide; a fenced block shows its
 * language and a button to copy it; and a quote opening with `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]` is a callout
 * (lib/markdown-alerts.js). Strikethrough, autolinks and footnotes come with GitHub's flavour.
 *
 * Pictures (`![alt](address)`, or an address of a picture on a line of its own) show as thumbnails; tapping one opens it in a lightbox.
 *
 * With `breaks` every line break shows (a comment, where Enter means a new line); else lines run on, as Markdown has it.
 *
 * A pasted link to one of pm's own tasks (https://pm.example.com/tasks/51) shows as a chip: the task's state as a circle and its
 * title (`taskChips={false}` leaves it a link). Only a link's address counts, not its words: Linear rewrites those, and a link to anything
 * else stays a link.
 */
export default function Markdown({ children, className = '', onToggleCheckbox = null, taskChips = true, breaks = false }) {
  return (
    <div className={`markdown ${className}`} data-image-gallery="">
      <ReactMarkdown urlTransform={urlTransform} remarkPlugins={[remarkGfm, remarkAlerts, ...(breaks ? [remarkLineBreaks] : [])]} components={componentsFor(onToggleCheckbox, taskChips)}>{String(children || '')}</ReactMarkdown>
    </div>
  );
}
