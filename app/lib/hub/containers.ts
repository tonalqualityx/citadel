/**
 * Containers: how the stored morning run's units become the hub's cards (spec 4). Pure: the run, the live state of every
 * member and Mike's own hub state go in; cards come out. It never adds a unit, never reorders and never ranks. It hides (an
 * item closed since the run, a Not now, a Wrong) and it groups.
 */
import { ADMIN_TAGS } from '@/lib/priority/admin-day';
import type { PriorityGroup, RankedUnit } from '@/lib/priority/types';
import { ADMIN_TITLE, COUNTED_LABEL, EMAILS_TITLE, STATUS, shortDate } from './copy';
import { earliestDate } from './dates';
import { CRISIS_TAG, DEAL_RUNGS, QUIET_DAYS, TODAY_CAP } from './rules';
import type { HubContainer, HubCountedCell, HubDate, HubKind, HubMark, HubStatus } from './types';

/** One item as read live when the hub loads (5.1). Every member of every unit gets one; the loader decides `open`. */
export interface HubLiveItem {
  ref: string;
  type: 'task' | 'question' | 'email' | 'site' | 'note' | 'report';
  title: string;
  open: boolean;
  client_id: string | null;
  project_id: string | null;
  site_id: string | null;
  tags: string[];
  accord_id: string | null;
  email_intent: string | null;
  date: HubDate | null;
  created_at: string;
  minutes: number | null;
  /** The Triage pile note. */
  triage: boolean;
}

export interface HubClientFacts {
  id: string;
  name: string;
  logo_url: string | null;
  logo_dark_url: string | null;
}

export interface HubProjectFacts {
  id: string;
  name: string;
  client_id: string | null;
  internal: boolean;
  done: { done: number; total: number } | null;
  date: HubDate | null;
}

/** Mike's own state on one key (3.1), as the loader read it. */
export interface HubStateFacts {
  return_at: string | null;
  wrong_at: string | null;
  new_cleared_at: string | null;
  bumps: number;
}

export interface ContainerInput {
  units: RankedUnit[];
  groups: PriorityGroup[];
  items: Record<string, HubLiveItem>;
  clients: Record<string, HubClientFacts>;
  projects: Record<string, HubProjectFacts>;
  states: Record<string, HubStateFacts>;
  /** Sites with an open incident, by site id: the domain. */
  incident_sites: Record<string, string>;
  /** At-once arrivals: refs of today's open board items with group_key 'new' (4.3). */
  arrivals: string[];
  /** Refs in the New spot, for "n new" (7.4). */
  new_refs: string[];
  now: Date;
  timezone: string;
}

/** Hidden by Mike's own state: a Wrong, or a Not now whose return is still ahead. */
export function isHidden(state: HubStateFacts | undefined, now: Date): boolean {
  if (!state) return false;
  if (state.wrong_at) return true;
  return !!state.return_at && new Date(state.return_at).getTime() > now.getTime();
}

export function isThreadRef(ref: string): boolean {
  return ref.startsWith('thread:');
}

/** Initials for a monogram tile: "Griswold Controls" -> "GC", "Nerd Herd" -> "NH". */
export function monogram(name: string | null | undefined): string | null {
  const words = (name ?? '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}

interface Draft {
  key: string;
  kind: HubKind;
  title: string;
  client_id: string | null;
  project_id: string | null;
  units: RankedUnit[];
  refs: string[]; // visible member refs, in unit position then member order
  extra: string[]; // arrivals and other refs that came from outside the run
}

function statusOf(kind: HubKind, best: RankedUnit | undefined): HubStatus {
  if (kind === 'incident') return STATUS.down;
  if (!best) return STATUS.plain;
  const w = best.line.waits_on;
  if (w.who === 'mike') return STATUS.go;
  if (w.who === 'client') return STATUS.wait;
  if (w.who === 'nobody' && (best.line.still.days ?? 0) > QUIET_DAYS) return STATUS.stuck;
  return STATUS.plain;
}

/** Which container one unit belongs to (4.2, first match wins). */
export function containerKeyFor(unit: RankedUnit, visible: string[], input: Pick<ContainerInput, 'items' | 'incident_sites'>): { key: string; kind: HubKind } {
  const line = unit.line;
  const items = visible.map((r) => input.items[r]).filter((i): i is HubLiveItem => !!i);
  const siteRef = visible.find((r) => r.startsWith('site:'));
  const siteFromRef = siteRef ? siteRef.slice(5) : null;
  const crisis = unit.rung === 'crisis' || items.some((i) => i.type === 'task' && i.tags.includes(CRISIS_TAG));
  const crisisSite = crisis ? items.find((i) => i.type === 'task' && i.site_id)?.site_id ?? line.site_id : null;
  const site = [siteFromRef, crisisSite].find((s) => !!s && input.incident_sites[s]);
  if (site) return { key: `c:incident:site:${site}`, kind: 'incident' };

  if (DEAL_RUNGS.includes(unit.rung) || items.some((i) => i.type === 'task' && i.accord_id)) return { key: `c:deal:unit:${line.unit_key}`, kind: 'deal' };

  const move = line.move ? input.items[line.move.ref] : undefined;
  const moveIsAdmin =
    !!move &&
    ((move.type === 'task' && move.tags.some((t) => ADMIN_TAGS.includes(t.toLowerCase()))) ||
      (move.type === 'email' && move.email_intent === 'admin') ||
      move.triage);
  const adminSender = line.kind === 'person' && !line.client_id && items.some((i) => i.type === 'email' && i.email_intent === 'admin');
  if (moveIsAdmin || adminSender) return { key: 'c:admin', kind: 'admin' };

  if (line.kind === 'project' && line.project_id) return { key: `c:project:${line.project_id}`, kind: 'project' };
  if (line.client_id) return { key: `c:client:${line.client_id}`, kind: 'client' };
  if (line.kind === 'person') return { key: `c:person:${line.unit_key.slice('person:'.length)}`, kind: 'person' };
  return { key: `c:item:${line.move?.ref ?? line.members[0] ?? line.unit_key}`, kind: 'item' };
}

function markOf(kind: HubKind, client: HubClientFacts | null, internal: boolean, title: string): HubMark {
  if (internal) return { logo_url: null, logo_dark_url: null, monogram: null, icon: kind };
  if (client) return { logo_url: client.logo_url, logo_dark_url: client.logo_dark_url, monogram: client.logo_url ? null : monogram(client.name), icon: kind };
  return { logo_url: null, logo_dark_url: null, monogram: kind === 'person' ? monogram(title) : null, icon: kind };
}

/** Every container the run gives, visible ones only, in run order; `c:emails` last when it holds anything (4.2 to 4.5). */
export function buildContainers(input: ContainerInput): HubContainer[] {
  const { now } = input;
  const nowKeys = new Set(input.groups.find((g) => g.key === 'now')?.unit_keys ?? []);
  const todayKeys = new Set(input.groups.find((g) => g.key === 'today')?.unit_keys ?? []);
  const newRefs = new Set(input.new_refs);
  const visibleItem = (ref: string): boolean => {
    const it = input.items[ref];
    return !!it && it.open && !isHidden(input.states[ref], now);
  };

  const drafts = new Map<string, Draft>();
  const units = [...input.units].sort((a, b) => a.position - b.position);
  for (const unit of units) {
    const visible = unit.line.members.filter(visibleItem);
    if (visible.length === 0) continue;
    const { key, kind } = containerKeyFor(unit, visible, input);
    let d = drafts.get(key);
    if (!d) {
      const line = unit.line;
      const projectId = kind === 'project' ? line.project_id : null;
      const clientId = kind === 'project' ? input.projects[projectId!]?.client_id ?? line.client_id : line.client_id;
      d = { key, kind, title: '', client_id: clientId, project_id: projectId, units: [], refs: [], extra: [] };
      drafts.set(key, d);
    }
    d.units.push(unit);
    for (const r of visible) if (!d.refs.includes(r)) d.refs.push(r);
  }

  // At-once arrivals: an incident breaks through to now; anything else waits in the New spot (4.3).
  for (const ref of input.arrivals) {
    if (!visibleItem(ref)) continue;
    const it = input.items[ref];
    const site = ref.startsWith('site:') ? ref.slice(5) : it.type === 'task' && it.tags.includes(CRISIS_TAG) ? it.site_id : null;
    if (!site || !input.incident_sites[site]) continue;
    const key = `c:incident:site:${site}`;
    let d = drafts.get(key);
    if (!d) {
      d = { key, kind: 'incident', title: '', client_id: it.client_id, project_id: null, units: [], refs: [], extra: [] };
      drafts.set(key, d);
    }
    if (!d.refs.includes(ref) && !d.extra.includes(ref)) d.extra.push(ref);
  }

  const out: HubContainer[] = [];
  for (const d of drafts.values()) {
    if (isHidden(input.states[d.key], now)) continue;
    const extra = d.extra.filter((r) => !d.refs.includes(r)).sort((a, b) => (input.items[a]?.created_at ?? '').localeCompare(input.items[b]?.created_at ?? ''));
    const refs = [...d.refs, ...extra];
    if (refs.length === 0) continue;
    const best = d.units[0];
    const project = d.project_id ? input.projects[d.project_id] : undefined;
    const client = d.client_id ? input.clients[d.client_id] ?? null : null;
    const internal = d.kind === 'project' && !!project?.internal;
    const site = d.kind === 'incident' ? d.key.slice('c:incident:site:'.length) : null;
    const title =
      d.kind === 'incident' ? `${input.incident_sites[site!]} is down`
      : d.kind === 'admin' ? ADMIN_TITLE
      : d.kind === 'project' ? project?.name ?? best?.line.title ?? 'A project'
      : d.kind === 'client' ? client?.name ?? best?.line.title ?? 'A client'
      : best?.line.title ?? input.items[refs[0]]?.title ?? 'Something for you';
    const moveUnit = d.units.find((u) => u.line.move && refs.includes(u.line.move.ref));
    const live = refs.map((r) => input.items[r]).filter((i): i is HubLiveItem => !!i);
    const order = d.units.length ? Math.min(...d.units.map((u) => u.position)) : null;
    const inNow = d.kind === 'incident' || d.units.some((u) => nowKeys.has(u.line.unit_key));
    const inToday = !inNow && d.units.some((u) => todayKeys.has(u.line.unit_key));
    const still = best?.line.still;
    const taskOnly = live.length === 1 && live[0].type === 'task' ? live[0].ref.slice(5) : null;
    out.push({
      key: d.key,
      kind: d.kind,
      title,
      client: client ? { id: client.id, name: client.name } : null,
      internal,
      mark: markOf(d.kind, client, internal, title),
      order,
      group: inNow ? 'now' : inToday ? 'today' : order !== null ? 'counted' : null,
      status: statusOf(d.kind, best),
      move: moveUnit?.line.move ? { text: moveUnit.line.move.text, minutes: moveUnit.line.move.minutes ?? null, ref: moveUnit.line.move.ref } : null,
      inside: {
        tasks: live.filter((i) => i.type === 'task').length,
        questions: live.filter((i) => i.type === 'question').length,
        emails: live.filter((i) => i.type === 'email').length,
      },
      done: d.kind === 'project' ? project?.done ?? null : null,
      quiet_since: still && still.since && (still.days ?? 0) > QUIET_DAYS ? shortDate(still.since, input.timezone) : null,
      date: earliestDate([...live.map((i) => i.date), project?.date ?? null]),
      person_waiting: best?.line.waits_on.name ?? null,
      new_count: refs.filter((r) => newRefs.has(r)).length,
      item_refs: refs,
      citadel_url: d.kind === 'project' && d.project_id ? `/projects/${d.project_id}` : d.kind === 'client' && d.client_id ? `/clients/${d.client_id}` : taskOnly ? `/tasks/${taskOnly}` : null,
      unit_keys: d.units.map((u) => u.line.unit_key),
    });
  }

  // Today: up to five, in order; a fold that leaves fewer is never topped up (4.3).
  const today = out.filter((c) => c.group === 'today').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const c of today.slice(TODAY_CAP)) c.group = 'counted';
  out.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));

  // Emails: every visible thread of every visible card, in card order (4.4).
  const threads: string[] = [];
  for (const c of out) for (const r of c.item_refs) if (isThreadRef(r) && !threads.includes(r)) threads.push(r);
  if (threads.length > 0 && !isHidden(input.states['c:emails'], now)) {
    out.push({
      key: 'c:emails',
      kind: 'emails',
      title: EMAILS_TITLE,
      client: null,
      internal: false,
      mark: { logo_url: null, logo_dark_url: null, monogram: null, icon: 'emails' },
      order: null,
      group: null,
      status: STATUS.go,
      move: null,
      inside: { tasks: 0, questions: 0, emails: threads.length },
      done: null,
      quiet_since: null,
      date: null,
      person_waiting: null,
      new_count: threads.filter((r) => newRefs.has(r)).length,
      item_refs: threads,
      citadel_url: null,
      unit_keys: [],
    });
  }
  return out;
}

/** The list a card belongs to (the count cells and `/hub/list/<key>`). */
export function listKeyOf(c: HubContainer): HubCountedCell['key'] | 'incident' {
  if (c.kind === 'incident') return 'incident';
  if (c.kind === 'deal') return 'deal';
  if (c.kind === 'project') return c.internal ? 'own' : 'clientproject';
  if (c.kind === 'emails') return 'emails';
  if (c.kind === 'money') return 'money';
  if (c.kind === 'admin') return 'admin';
  return 'client';
}

/** C's count cells, in a fixed order (5.1): cards per kind; Emails and Admin count their items. */
export function countCells(containers: HubContainer[]): HubCountedCell[] {
  const order: HubCountedCell['key'][] = ['deal', 'clientproject', 'client', 'own', 'emails', 'money', 'admin'];
  const icon: Record<HubCountedCell['key'], HubKind> = { deal: 'deal', clientproject: 'project', client: 'client', own: 'project', emails: 'emails', money: 'money', admin: 'admin' };
  return order.map((key) => {
    const of = containers.filter((c) => listKeyOf(c) === key);
    const count = key === 'emails' || key === 'admin' ? of.reduce((n, c) => n + c.item_refs.length, 0) : of.length;
    return { key, icon: icon[key], internal: key === 'own', label: COUNTED_LABEL[key], count };
  });
}
