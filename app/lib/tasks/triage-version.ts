/**
 * The release version of a Triage card: a short hash of everything Release depends on. The card payload carries it; the tap sends it
 * back; the server refuses (409 card_changed) when it no longer matches, so a tap never does something other than what the owner read.
 * It covers the card's text too (cardTextHash), so an edited why, what's wanted or done-when voids a yes given to the card before the edit.
 * Pure: no database.
 */
import { createHash } from 'node:crypto';

export interface ReleaseVersionInput {
  kind: string | null;
  assignee_id: string | null;
  project_id: string | null;
  project_status: string | null;
  site_id: string | null;
  client_id: string | null;
  /** The card's triage_rev: goes up on every change the owner should see (kind, project, shape, sitemap, dates, questions, plan). */
  triage_rev: number;
  /** Open questions only. */
  questions: { id: string; if_nobody_action: string }[];
  /** cardTextHash of the card's title, description and checklist text: any edit to what's wanted, the why or done-when moves the version. */
  text_hash: string;
}

/** A requirement entry as stored: an item (text) or a section (title and items). */
type ReqEntry = { text?: unknown; title?: unknown; items?: unknown };

/** The text of every checklist line in order, trimmed. Ticks, ids and who ticked are not part of it. A section adds its title, then its items. */
function requirementTexts(requirements: unknown): string[] {
  if (!Array.isArray(requirements)) return [];
  const out: string[] = [];
  for (const e of requirements as ReqEntry[]) {
    if (!e || typeof e !== 'object') continue;
    if (typeof e.text === 'string') out.push(e.text.trim());
    if (typeof e.title === 'string') out.push(`section: ${e.title.trim()}`);
    if (Array.isArray(e.items)) for (const i of e.items as ReqEntry[]) if (i && typeof i.text === 'string') out.push(i.text.trim());
  }
  return out;
}

/** Keys of a BlockNote document that hold structure or formatting, never words a person typed: skipped by descriptionText. */
const STRUCTURE_KEYS = new Set(['id', 'type', 'props', 'styles']);

/**
 * Every piece of text in a description, in order: each string in a stored BlockNote document except block ids, block types, props and
 * styles (so a save that changes nothing, or only regenerates block ids, does not move the hash), and every word a person typed, a date or
 * a uuid in the text included. A description that is not JSON is its own text.
 */
export function descriptionText(description: unknown): string[] {
  let v: unknown = description;
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t.startsWith('[') && !t.startsWith('{')) return t ? [t] : [];
    try {
      v = JSON.parse(t);
    } catch {
      return [t];
    }
  }
  const out: string[] = [];
  const walk = (x: unknown): void => {
    if (typeof x === 'string') {
      if (x.trim()) out.push(x);
    } else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x as Record<string, unknown>)) if (!STRUCTURE_KEYS.has(k)) walk(y);
  };
  walk(v);
  return out;
}

/**
 * A short hash of the card's text: its title, every piece of text in its description (descriptionText) and the text of each checklist
 * line. A null description hashes as [].
 * Mike, 2026-11-28: "never release something automatically when I've just made a bunch of changes" (task b6ba58b0).
 */
export function cardTextHash(t: { title: string | null; description: unknown; requirements: unknown }): string {
  const canon = JSON.stringify([(t.title ?? '').trim(), t.description == null ? [] : descriptionText(t.description), requirementTexts(t.requirements)]);
  return createHash('sha256').update(canon).digest('hex').slice(0, 32);
}

import { CARD_CHANGED_MESSAGE } from './triage-copy';
export { CARD_CHANGED_MESSAGE };

export function releaseVersion(i: ReleaseVersionInput): string {
  const qs = [...i.questions].sort((a, b) => a.id.localeCompare(b.id)).map((q) => `${q.id}:${q.if_nobody_action}`);
  const canon = JSON.stringify([i.kind, i.assignee_id, i.project_id, i.project_status, i.site_id, i.client_id, qs, i.triage_rev, i.text_hash]);
  return createHash('sha256').update(canon).digest('hex').slice(0, 32);
}
