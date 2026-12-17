/**
 * The one or two sentences under a task on the hub: what is wanted, in plain words. Pure: no database.
 *
 * The card's "What's wanted:" text comes first. A card without one gives its opening prose, the text before its first labelled part.
 * Labelled parts (Finalized by, Why it matters, Plan, Source, Ask ...) never show. A link shows as its label, or not at all when the label
 * is an address; no address, piece of one, or key-link code ever prints. A line that carries a secret drop link is left out whole.
 * Mike, 2026-12-17, on the my-work screen whose summaries began with a cut link and printed a key-link code: "it's hard to ingest" (task 848fd9ab).
 */

export const ITEM_SUMMARY_MAX = 320;
const MAX_SENTENCES = 2;

// Where something was taken out: lets a word left pointing at nothing go with it ("loaded on <link>." reads "loaded."), and only there.
const GONE = '\u0000';

const LABEL_WORDS = "What['’]?s wanted|Why it matters|Why|Done when|Finalized by|Where to look|Out of scope|Related skill(?: or shape)?|Resources|Resource|Sources|Source|Plan|Context|Ask|Attachments|Links|Project folder|Live site";
// "What's wanted:" opening the text, or opening a sentence later on the same line ("Plan: <link> (Plan tab). What's wanted: ...").
const WANTED_RE = /(?:^|[.!?]["'”’)]?\s+)What['’]?s wanted\b[^:.!?]{0,40}:\s*(.*)$/i;
// A card label opening a sentence after the first one on a line: where a part ends ("Approve the draft. Finalized by: nothing.").
const INLINE_LABEL_RE = new RegExp(`(?:[.!?]["'”’)]?|${GONE})\\s+(?:${LABEL_WORDS})\\b\\s*(?:\\([^)]*\\)\\)?)?[^:.!?]{0,40}:`, 'i');
// A short label at the start of a line, up to its colon: "Finalized by:", "Ask (verbatim, Mike, 2026-12-17 3:05 PM ET):".
const LABEL_RE = /^([A-Z][A-Za-z'’ -]{0,40}?(?:\s*\([^)]*\))?)\s*:(?:\s+(.*))?$/;
// The labels cards carry, however long their bracketed note ("Ask (verbatim, Mike, 2026-11-25 (relayed on task 9660931e)):").
const KNOWN_LABEL_RE = new RegExp(`^(?:${LABEL_WORDS})\\b\\s*[(:]`, 'i');
// Labels whose text says nothing about what is wanted, so they never stand in as the summary.
const META_LABEL_RE = /^(Finalized by|Why it matters|Why|Plan|Source|Sources|Resources|Resource|Related skill|Done when|Where to look|Out of scope|Attachments|Links|Project folder|Live site)\b/i;
const SECRET_RE = /secret[\s-]drop/i;

const MD_LINK_RE = /\[([^\]]*)\]\(([^)]*)\)/g;
// An address ends before a closing full stop, comma or bracket, so the sentence keeps its own punctuation.
const URL_RE = /(?:\b(?:https?|ftp):\/\/|\bwww\.)(?:[^\s<>"]*[^\s<>".,;:!?)'”’])?(\s*\([^)]{0,40}\))?/gi;
const HOST_PATH_RE = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/(?:[^\s<>"]*[^\s<>".,;:!?)'”’])?/gi;
const CODE_RE = /[A-Za-z0-9_-]{32,}/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const BARE_DOMAIN_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/:?#]\S*)?$/i;

/** A link's visible words: kept when they describe it, dropped when they are an address (full, bare domain, relative path or code). */
export function linkLabel(label: string, href = ''): string {
  const l = label.trim();
  if (!l) return GONE;
  if (href && l === href.trim()) return GONE;
  if (/^(?:[a-z][a-z0-9+.-]*:|www\.|\/|\.{1,2}\/|#|\?)/i.test(l)) return GONE;
  if (BARE_DOMAIN_RE.test(l) || /^[A-Za-z0-9_-]{32,}$/.test(l)) return GONE;
  return label;
}

interface Line {
  type: string;
  text: string;
}

function inlineText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => {
      const o = c as { type?: string; text?: string; href?: string; content?: unknown };
      if (o && o.type === 'link') return linkLabel(inlineText(o.content), typeof o.href === 'string' ? o.href : '');
      return typeof o?.text === 'string' ? o.text : '';
    })
    .join('');
}

/** A stored description (BlockNote blocks as JSON text or parsed, or plain text) as lines, nested blocks in reading order. */
function linesOf(description: unknown): Line[] {
  let v: unknown = description;
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return [];
    try {
      v = t.startsWith('[') ? JSON.parse(t) : t;
    } catch {
      v = t;
    }
  }
  if (typeof v === 'string') {
    return v.split(/\r?\n/).map((t) => t.trim()).filter(Boolean).map((t) => (/^(?:[-*+•]|\d+[.)])\s+/.test(t) ? { type: 'bulletListItem', text: t.replace(/^(?:[-*+•]|\d+[.)])\s+/, '') } : { type: 'paragraph', text: t }));
  }
  if (!Array.isArray(v)) return [];
  const out: Line[] = [];
  const walk = (blocks: unknown[]) => {
    for (const b of blocks) {
      const o = b as { type?: string; content?: unknown; children?: unknown };
      if (!o || typeof o !== 'object') continue;
      const text = inlineText(o.content).trim();
      if (text && text !== GONE) out.push({ type: typeof o.type === 'string' ? o.type : 'paragraph', text });
      if (Array.isArray(o.children)) walk(o.children);
    }
  };
  walk(v);
  return out;
}

const isLabel = (t: string) => LABEL_RE.test(t) || KNOWN_LABEL_RE.test(t);

/** The text up to the next card label that opens a later sentence on the same line. */
function untilNextLabel(text: string): string {
  const m = INLINE_LABEL_RE.exec(text);
  if (!m) return text;
  const stop = m[0].search(/\s/); // keep the sentence's own full stop
  return text.slice(0, m.index + Math.max(stop, 0));
}

/** A line as plain sentences: no address, no piece of one, no code, no "(Plan tab)". */
export function plainSentences(text: string): string {
  return untilNextLabel(
    text
      .replace(MD_LINK_RE, (_m, label: string, href: string) => linkLabel(label, href))
      .replace(/\([^()]*(?:https?:\/\/|www\.)[^()]*\)/gi, GONE)
      .replace(URL_RE, GONE)
      .replace(HOST_PATH_RE, GONE)
      .replace(CODE_RE, GONE)
      .replace(UUID_RE, GONE)
      .replace(/\(\s*Plan tab\s*\)/gi, GONE),
  )
    .replace(/\(\s*[\u0000\s,;:]*\)/g, GONE)
    // a word or label left pointing at nothing once its address is gone
    .replace(/\s+(?:on|at|in|from|to|see|via|here|card|task)\s*\u0000/gi, GONE)
    .replace(/\b[A-Z][A-Za-z'’ -]{0,30}:\s*\u0000[\s\u0000]*(?=$|[.!?,;])/g, GONE)
    .replace(/\u0000/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?)])/g, '$1')
    .replace(/([(])\s+/g, '$1')
    .replace(/([,;:])(?=[.!?])/g, '')
    .replace(/^[\s.,;:!?)-]+/, '')
    .replace(/[\s,;:(-]+$/, '')
    .trim();
}

const capital = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function firstSentences(text: string): string {
  const parts = text.split(/(?<=[.!?]["'”’)]?)\s+(?=["'“‘(]?[A-Z0-9])/);
  let out = parts.slice(0, MAX_SENTENCES).join(' ').trim();
  if (out.length > ITEM_SUMMARY_MAX) {
    const cut = out.slice(0, ITEM_SUMMARY_MAX - 1);
    const space = cut.lastIndexOf(' ');
    out = `${(space > ITEM_SUMMARY_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, '')}…`;
  }
  return capital(out);
}

/** A stored description (BlockNote JSON as a string or already parsed, or plain text) as the hub's summary, or null when it has none. */
export function itemSummary(description: unknown): string | null {
  const lines = linesOf(description).filter((l) => !SECRET_RE.test(l.text));
  if (lines.length === 0) return null;

  const pick = (text: string): string | null => {
    const plain = plainSentences(text);
    return plain ? firstSentences(plain) : null;
  };

  // 1. The card's What's wanted text (its bullets, each its own sentence, when the line itself is only the label).
  for (let i = 0; i < lines.length; i++) {
    const m = WANTED_RE.exec(lines[i].text);
    if (!m) continue;
    let text = untilNextLabel(m[1].trim());
    if (!plainSentences(text)) {
      const bullets: string[] = [];
      for (let j = i + 1; j < lines.length && lines[j].type !== 'paragraph'; j++) {
        const b = plainSentences(lines[j].text);
        if (b) bullets.push(capital(b).replace(/[.;,]?$/, '.'));
      }
      text = bullets.join(' ');
    }
    const s = text ? pick(text) : null;
    if (s) return s;
  }

  // 2. The opening prose: the lines before the first labelled part, skipping a labelled part's own bullets.
  const lead: string[] = [];
  let inLabel = false;
  for (const l of lines) {
    if (isLabel(l.text)) {
      if (lead.length) break;
      inLabel = true;
      continue;
    }
    if (inLabel && l.type !== 'paragraph') continue;
    inLabel = false;
    lead.push(l.text);
    if (INLINE_LABEL_RE.test(l.text)) break;
  }
  const fromLead = lead.length ? pick(lead.join(' ')) : null;
  if (fromLead) return fromLead;

  // 3. Only labelled lines: the first label that says what the card is about.
  for (const l of lines) {
    const m = LABEL_RE.exec(l.text);
    if (!m || META_LABEL_RE.test(m[1]) || !m[2]) continue;
    const s = pick(m[2]);
    if (s) return s;
  }
  return null;
}
