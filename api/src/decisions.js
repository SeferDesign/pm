// A question an agent ended on, as a card to decide from (SDC-303). The launch prompt (launch.js) asks for a shape that reads well as plain
// Markdown in the thread too: a `## Decision: …` heading, a few lines, captioned screenshots, then `Options:` and a numbered list. Anything
// else an agent asks is still a card, with its reply as the text and no buttons.

const headingPattern = /^#{1,4}[ \t]*\**[ \t]*Decision[ \t]*:[ \t]*(.+?)[ \t*#]*$/im;
const optionsPattern = /^[ \t]*(?:#{1,4}[ \t]*)?\**[ \t]*Options[ \t]*\**[ \t]*:?[ \t]*\**[ \t]*$/i;
const itemPattern = /^[ \t]{0,3}(?:\d+[.)]|[-*+])[ \t]+(.*)$/;
const recommendedPattern = /[ \t]*[([][ \t]*recommended[ \t]*[)\]]/i;
const limits = { text: 8000, title: 300, body: 4000, options: 6, label: 120, detail: 300 };

/** One list item as { label, detail, recommended }: `**Label** (recommended): detail`, or `Label: detail`, or only a label. */
function option(raw) {
  const recommended = recommendedPattern.test(raw);
  const text = raw.replace(recommendedPattern, '').trim();
  const bold = /^\*\*(.+?)\*\*(.*)$/s.exec(text);
  const plain = bold || /^(.+?)(?:[ \t]+[—–-][ \t]+|:[ \t]+)(.*)$/s.exec(text);
  const label = (plain ? plain[1] : text).replace(/\*\*|`/g, '').replace(/[ \t]*[:.]$/, '').trim();
  const detail = (plain ? plain[2] : '').replace(/^[ \t]*[:—–-]+[ \t]*/, '').trim();
  return label ? { label: label.slice(0, limits.label), detail: detail.slice(0, limits.detail), recommended } : null;
}

/** Takes the `Options:` list off a text: { options, body }, the body being the rest of it. */
function splitOptions(text) {
  const lines = text.split('\n');
  const at = lines.findLastIndex((line) => optionsPattern.test(line));
  if (at < 0) return { options: [], body: text };
  const items = [];
  let next = at + 1;
  for (; next < lines.length; next += 1) {
    const line = lines[next];
    const item = itemPattern.exec(line);
    if (item) items.push(item[1]);
    else if (items.length && /^[ \t]{2,}\S/.test(line)) items[items.length - 1] += ` ${line.trim()}`;
    else if (line.trim()) break;
  }
  const options = items.map(option).filter(Boolean).slice(0, limits.options);
  if (!options.length) return { options: [], body: text };
  return { options, body: [...lines.slice(0, at), ...lines.slice(next)].join('\n') };
}

/**
 * The card for what an agent asked: `text` is its reply as Markdown, `images` the screenshots it sent with it ([{ url, alt }]). The
 * pictures are taken out of the text (their files are on the Mac; the card shows the copies pm keeps). Null when there is nothing to show.
 */
export function decisionFrom(text, images = []) {
  let source = String(text || '').slice(0, limits.text).replace(/\r\n?/g, '\n').replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '');
  const heading = headingPattern.exec(source);
  // What came before the heading is the report on the work, not the question.
  if (heading) source = source.slice(heading.index + heading[0].length);
  const { options, body } = splitOptions(source);
  let rest = body.replace(/\n{3,}/g, '\n\n').trim();
  // A long reply that is not a card is shown from its end, where the question is.
  if (rest.length > limits.body) rest = heading ? `${rest.slice(0, limits.body)}…` : `…${rest.slice(-limits.body)}`;
  const title = heading ? heading[1].replace(/\*\*|`/g, '').trim().slice(0, limits.title) : null;
  return title || rest || options.length ? { title, body: rest, options, images } : null;
}
