import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const isExternal = (href = '') => /^https?:\/\//.test(href);

const components = {
  // Text from other systems may link anywhere: external links open in a new tab, and only web, mail and in-page links are kept.
  a({ href, children }) {
    if (!href || !/^(https?:|mailto:|#|\/)/.test(href)) return <span>{children}</span>;
    return <a href={href} {...(isExternal(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>;
  },
  input: (props) => <input {...props} disabled />
};

/**
 * Text written in Markdown by another system (an issue body, a ClickUp description, a note), shown formatted. Raw HTML in it
 * is never rendered: react-markdown leaves it out, so a description cannot inject anything into the page.
 */
export default function Markdown({ children, className = '' }) {
  return (
    <div className={`markdown ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{String(children || '')}</ReactMarkdown>
    </div>
  );
}
