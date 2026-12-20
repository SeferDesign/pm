// A task made from a comment (SDC-219): the comment's text is the description and its first line the title. The AI's comments carry a line
// before the answer and the hint on how to reply after it (api/src/research.js); neither belongs in a task.
const rule = String.raw`(?:---|\*\*\*|___)`;
const head = new RegExp(String.raw`^[\s\S]{0,300}?\bThe AI (?:replied:|(?:finished researching this task\. Here is what it found|finished the design work on this task\. Here is what it made):)[ \t]*\n+[ \t]*${rule}[ \t]*\n+`);
const tail = new RegExp(String.raw`(?:\n+[ \t]*${rule}[ \t]*)?\n+[ \t]*_?Start a reply with[^\n]*to ask the AI more\.?_?\s*$`);

/** The AI's comment as it is shown: without the line that says what it is (and the mention the source put before it), which its style already says. */
export function withoutLeadIn(body) {
  return String(body ?? '').trim().replace(head, '').trim();
}

/** What a comment says, without the AI's lead-in and reply hint (a comment of anyone else comes back trimmed, as it is). */
export function commentText(body) {
  const text = String(body ?? '').trim();
  return text.replace(head, '').replace(tail, '').trim();
}

const maxTitle = 100;

/** A short title from a comment's first line: no Markdown marks, cut at a word. */
function titleOf(text) {
  const line = text.split('\n').map((each) => each.trim()).find((each) => each && !/^(?:---|\*\*\*|___)$/.test(each)) || '';
  const plain = line
    .replace(/^(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ x/]\]\s+)?|\d+[.)]\s+)+/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxTitle) return plain;
  const cut = plain.slice(0, maxTitle);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), maxTitle / 2)).replace(/[\s.,;:]+$/, '')}…`;
}

/** The title and description a task made from this comment starts with. */
export function commentDraft(body) {
  const text = commentText(body);
  return { title: titleOf(text), body: text };
}
