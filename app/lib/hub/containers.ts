/**
 * Containers: how the stored morning run's units become the hub's cards (spec 4). Pure: the run, the live state of every
 * member and Mike's own hub state go in; cards come out. It never adds a unit, never reorders and never ranks. It hides (an
 * item closed since the run, a Not now, a Wrong) and it groups.
 */
import { ADMIN_TAGS } from '@/lib/priority/admin-day';
import type { PriorityGroup, RankedUnit } from '@/lib/priority/types';
import { ADMIN_TITLE, COUNTED_LABEL, EMAILS_TITLE, MONEY_TITLE, STATUS, shortDate } from './copy';
import { earliestDate } from './dates';
import { isDealMailbox, isPublicationUnit, resolveDealForUnit, threadAccount, type HubDealRef } from './deal-match';
import { CRISIS_TAG, DEAL_RUNGS, KNOWN_FIX_RE, MONEY_TAG, MONEY_TAG_PREFIX, QUIET_DAYS, TODAY_CAP } from './rules';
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
  /** Step 3: the incident a task hangs inside (`Task.incident_id`). */
  incident_id?: string | null;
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
  /** The last Not now (step 3: an incident's put-off ends at its next timeline line, 7.1). */
  not_now_at?: string | null;
}

/** An open incident (step 3, 3.2): one card per outage, whether or not the run holds it. */
export interface HubIncidentRef {
  id: string;
  site_id: string;
  title: string;
  client_id: string | null;
  /** When the newest timeline line reached it. */
  last_event_at: string | null;
  /** Its tasks, `task:<id>`. */
  task_refs: string[];
}

export interface ContainerInput {
  units: RankedUnit[];
  groups: PriorityGroup[];
  items: Record<string, HubLiveItem>;
  clients: Record<string, HubClientFacts>;
  projects: Record<string, HubProjectFacts>;
  states: Record<string, HubStateFacts>;
  /** Sites with an open site down signal, by site id: the domain (step 1; a signal with no incident record yet). */
  incident_sites: Record<string, string>;
  /** Open incidents (step 3). A site with one shows it as `c:incident:<id>` instead of the step 1 site key. */
  incidents?: HubIncidentRef[];
  /** At-once arrivals: refs of today's open board items with group_key 'new' (4.3). */
  arrivals: string[];
  /** Refs in the New spot, for "n new" (7.4). */
  new_refs: string[];
  /** Open deals the run's units point at (step 4). A unit that resolves to one shows as `c:deal:<accord id>`. */
  deals?: HubDealRef[];
  /** Step 5: money owed read live (9.3.1). The Money owed card shows when anything is owed, or a source could not be read. */
  money?: { count: number; failed: number };
  /** Task 181b9b49: the cards Mike put on Today for today, oldest first. `key` is an item ref or a card key. */
  pins?: HubPinFacts[];
  /** Task 181b9b49: the open groups made by hand. Their items leave the cards they would join and show inside them. */
  made_groups?: HubGroupFacts[];
  /** Task 181b9b49: a pinned project card the run does not hold shows his work on it (the my-work refs, by card key). */
  pin_project_refs?: Record<string, string[]>;
  now: Date;
  timezone: string;
}

/** One card Mike put on Today (task 181b9b49). */
export interface HubPinFacts {
  key: string;
  place: number;
  /** When it was last put there (a move to a new place counts): the newest placement wins a tie and a hide is compared to it. */
  placed_at: string;
}

/** One group made by hand (task 181b9b49). */
export interface HubGroupFacts {
  id: string;
  title: string;
  refs: string[];
}

export function groupKey(id: string): string {
  return `c:group:${id}`;
}

/** When Mike last hid a key (a Not now or a Wrong), or null. */
function hiddenSince(state: HubStateFacts | undefined): number | null {
  if (!state) return null;
  const at = [state.wrong_at, state.not_now_at].filter((v): v is string => !!v).map((v) => new Date(v).getTime());
  return at.length ? Math.max(...at) : null;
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

/** The open incident for a site, if any (step 3). */
function incidentForSite(input: Pick<ContainerInput, 'incidents'>, siteId: string | null | undefined): HubIncidentRef | undefined {
  return siteId ? input.incidents?.find((i) => i.site_id === siteId) : undefined;
}

/** Which container one unit belongs to (4.2, first match wins). */
export function containerKeyFor(unit: RankedUnit, visible: string[], input: Pick<ContainerInput, 'items' | 'incident_sites' | 'incidents' | 'deals' | 'money'>): { key: string; kind: HubKind } {
  const line = unit.line;
  const items = visible.map((r) => input.items[r]).filter((i): i is HubLiveItem => !!i);
  // Step 3: a task that hangs inside an open incident is in that incident's card.
  const inside = items.map((i) => (i.type === 'task' && i.incident_id ? input.incidents?.find((x) => x.id === i.incident_id) : undefined)).find((x) => !!x);
  if (inside) return { key: `c:incident:${inside.id}`, kind: 'incident' };
  const siteRef = visible.find((r) => r.startsWith('site:'));
  const siteFromRef = siteRef ? siteRef.slice(5) : null;
  // A known single step fix (an expired certificate, a plugin to switch off, a domain to renew) stays its own emergency task,
  // never inside an incident (9.1.1).
  const outageItems = items.filter((i) => !(i.type === 'task' && KNOWN_FIX_RE.test(i.title)));
  const crisis = (unit.rung === 'crisis' && outageItems.length > 0) || outageItems.some((i) => i.type === 'task' && i.tags.includes(CRISIS_TAG));
  const crisisSite = crisis ? outageItems.find((i) => i.type === 'task' && i.site_id)?.site_id ?? line.site_id : null;
  const recorded = [siteFromRef, crisisSite].map((s) => incidentForSite(input, s)).find((x) => !!x);
  if (recorded) return { key: `c:incident:${recorded.id}`, kind: 'incident' };
  const site = [siteFromRef, crisisSite].find((s) => !!s && input.incident_sites[s]);
  if (site) return { key: `c:incident:site:${site}`, kind: 'incident' };

  // Step 4: a unit that resolves to an open deal (a member task's accord, a source thread, the source unit) is that deal's card.
  const taskAccord = (r: string) => (input.items[r]?.type === 'task' ? input.items[r].accord_id : null);
  const deal = input.deals?.length ? resolveDealForUnit(unit, taskAccord, input.deals) : null;
  if (deal) return { key: `c:deal:${deal.id}`, kind: 'deal' };
  // A sales unit whose mail came into a publication's inbox is never a deal (9.2.2).
  const salesUnit = DEAL_RUNGS.includes(unit.rung) && !isPublicationUnit(line.members);
  if (salesUnit || items.some((i) => i.type === 'task' && i.accord_id)) return { key: `c:deal:unit:${line.unit_key}`, kind: 'deal' };

  // Step 5: money owed to us (a billing alert, the payment-stop clock's tasks) is the Money owed card (4.2), but only on a day
  // the card shows: with nothing owed, the unit keeps its ordinary card so the task is still seen (9.3.3).
  const moneyShown = !!input.money && (input.money.count > 0 || input.money.failed > 0);
  if (moneyShown && items.some((i) => i.type === 'task' && isMoneyTask(i.tags))) return { key: 'c:money', kind: 'money' };

  const move = line.move ? input.items[line.move.ref] : undefined;
  const moveIsAdmin =
    !!move &&
    ((move.type === 'task' && move.tags.some((t) => ADMIN_TAGS.includes(t.toLowerCase()))) ||
      (move.type === 'email' && move.email_intent === 'admin') ||
      move.triage);
  const adminSender = line.kind === 'person' && !line.client_id && items.some((i) => i.type === 'email' && i.email_intent === 'admin');
  if (moveIsAdmin || adminSender) return { key: 'c:admin', kind: 'admin' };
  // The money owed rung (a failed autopay) after Admin: an autopay of a bill Mike owes stays on the Admin card (9.3.1).
  if (moneyShown && unit.rung === 'money_owed') return { key: 'c:money', kind: 'money' };

  return plainKeyFor(line, line.move?.ref ?? line.members[0] ?? line.unit_key);
}

/** A task tagged as money owed to us: a billing alert, or one of the payment-stop clock's tasks (4.2). */
export function isMoneyTask(tags: string[]): boolean {
  return tags.some((t) => t === MONEY_TAG || t.startsWith(MONEY_TAG_PREFIX));
}

/** The card a unit's item goes to when it is not deal, incident or admin work: its project, client, sender, or itself. */
function plainKeyFor(line: RankedUnit['line'], ref: string): { key: string; kind: HubKind } {
  if (line.kind === 'project' && line.project_id) return { key: `c:project:${line.project_id}`, kind: 'project' };
  if (line.client_id) return { key: `c:client:${line.client_id}`, kind: 'client' };
  if (line.kind === 'person') return { key: `c:person:${line.unit_key.slice('person:'.length)}`, kind: 'person' };
  return { key: `c:item:${ref}`, kind: 'item' };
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
  const incidentById = new Map((input.incidents ?? []).map((i) => [i.id, i]));
  const incidentOfKey = (key: string): HubIncidentRef | undefined => (key.startsWith('c:incident:') && !key.startsWith('c:incident:site:') ? incidentById.get(key.slice('c:incident:'.length)) : undefined);
  /** A card hidden by Mike's state; an incident's Not now also ends at its next timeline line (7.1). */
  const cardHidden = (key: string): boolean => {
    const st = input.states[key];
    if (!isHidden(st, now)) return false;
    const inc = incidentOfKey(key);
    if (inc && st && !st.wrong_at && st.not_now_at && inc.last_event_at && new Date(inc.last_event_at).getTime() > new Date(st.not_now_at).getTime()) return false;
    return true;
  };

  const madeGroups = input.made_groups ?? [];
  const groupOfRef = new Map<string, string>();
  for (const g of madeGroups) for (const r of g.refs) if (!groupOfRef.has(r)) groupOfRef.set(r, groupKey(g.id));

  const drafts = new Map<string, Draft>();
  const units = [...input.units].sort((a, b) => a.position - b.position);
  for (const unit of units) {
    const visible = unit.line.members.filter(visibleItem);
    if (visible.length === 0) continue;
    const { key, kind } = containerKeyFor(unit, visible, input);
    // A deal card holds only mail from our own mailboxes: a publication thread grouped with it by the same sender goes to the
    // sender's own card instead, so it can neither sit on the deal nor give the deal its next step (9.2.2).
    const pub = kind === 'deal' ? visible.filter((r) => r.startsWith('thread:') && !isDealMailbox(threadAccount(r))) : [];
    const placed: Array<{ key: string; kind: HubKind; refs: string[] }> = pub.length
      ? [{ key, kind, refs: visible.filter((r) => !pub.includes(r)) }, { ...plainKeyFor(unit.line, pub[0]), refs: pub }]
      : [{ key, kind, refs: visible }];
    // A group made by hand takes its items out of the card they would join (task 181b9b49); an incident keeps its own.
    const placements: Array<{ key: string; kind: HubKind; refs: string[] }> = [];
    for (const p of placed) {
      if (p.kind === 'incident') {
        placements.push(p);
        continue;
      }
      const own = p.refs.filter((r) => !groupOfRef.has(r));
      if (own.length) placements.push({ ...p, refs: own });
      const byGroup = new Map<string, string[]>();
      for (const r of p.refs) {
        const g = groupOfRef.get(r);
        if (g) byGroup.set(g, [...(byGroup.get(g) ?? []), r]);
      }
      for (const [g, refs] of byGroup) placements.push({ key: g, kind: 'group', refs });
    }
    for (const p of placements) {
      if (!p.refs.length) continue;
      let d = drafts.get(p.key);
      if (!d) {
        const line = unit.line;
        const projectId = p.kind === 'project' ? line.project_id : null;
        const dealRef = p.kind === 'deal' && !p.key.startsWith('c:deal:unit:') ? input.deals?.find((x) => `c:deal:${x.id}` === p.key) : undefined;
        const clientId = p.kind === 'money' ? null : p.kind === 'project' ? input.projects[projectId!]?.client_id ?? line.client_id : dealRef?.client_id ?? line.client_id;
        d = { key: p.key, kind: p.kind, title: '', client_id: clientId, project_id: projectId, units: [], refs: [], extra: [] };
        drafts.set(p.key, d);
      }
      if (!d.units.includes(unit)) d.units.push(unit);
      for (const r of p.refs) if (!d.refs.includes(r)) d.refs.push(r);
    }
  }

  // At-once arrivals: an incident breaks through to now; anything else waits in the New spot (4.3).
  for (const ref of input.arrivals) {
    if (!visibleItem(ref)) continue;
    const it = input.items[ref];
    // A known single step fix arriving stays its own task, never inside an incident (9.1.1).
    const outageTask = it.type === 'task' && it.tags.includes(CRISIS_TAG) && !KNOWN_FIX_RE.test(it.title);
    const site = ref.startsWith('site:') ? ref.slice(5) : outageTask ? it.site_id : null;
    const recorded = (it.type === 'task' && it.incident_id ? incidentById.get(it.incident_id) : undefined) ?? incidentForSite(input, site);
    if (!recorded && (!site || !input.incident_sites[site])) continue;
    const key = recorded ? `c:incident:${recorded.id}` : `c:incident:site:${site}`;
    let d = drafts.get(key);
    if (!d) {
      d = { key, kind: 'incident', title: '', client_id: it.client_id, project_id: null, units: [], refs: [], extra: [] };
      drafts.set(key, d);
    }
    if (!d.refs.includes(ref) && !d.extra.includes(ref)) d.extra.push(ref);
  }

  // Step 3: every open incident is one card under now, whether or not the run holds it, with its site signal and its tasks inside.
  for (const inc of input.incidents ?? []) {
    const key = `c:incident:${inc.id}`;
    let d = drafts.get(key);
    if (!d) {
      d = { key, kind: 'incident', title: '', client_id: inc.client_id, project_id: null, units: [], refs: [], extra: [] };
      drafts.set(key, d);
    }
    for (const ref of [`site:${inc.site_id}`, ...inc.task_refs]) {
      if (visibleItem(ref) && !d.refs.includes(ref) && !d.extra.includes(ref)) d.extra.push(ref);
    }
  }

  // Task 181b9b49: a group made by hand holds every visible item named in it, whether or not the run holds them. An item an
  // incident card holds stays there.
  const inIncident = new Set([...drafts.values()].filter((d) => d.kind === 'incident').flatMap((d) => [...d.refs, ...d.extra]));
  for (const g of madeGroups) {
    const key = groupKey(g.id);
    let d = drafts.get(key);
    if (!d) {
      d = { key, kind: 'group', title: '', client_id: null, project_id: null, units: [], refs: [], extra: [] };
      drafts.set(key, d);
    }
    for (const r of g.refs) if (groupOfRef.get(r) === key && visibleItem(r) && !inIncident.has(r) && !d.refs.includes(r) && !d.extra.includes(r)) d.extra.push(r);
  }

  // Step 5: the Money owed card is there whenever something is owed, whether or not the run holds a money unit (9.3.3).
  const moneyShown = !!input.money && (input.money.count > 0 || input.money.failed > 0);
  if (moneyShown && !drafts.has('c:money')) drafts.set('c:money', { key: 'c:money', kind: 'money', title: '', client_id: null, project_id: null, units: [], refs: [], extra: [] });

  const out: HubContainer[] = [];
  for (const d of drafts.values()) {
    if (cardHidden(d.key)) continue;
    const extra = d.extra.filter((r) => !d.refs.includes(r)).sort((a, b) => (input.items[a]?.created_at ?? '').localeCompare(input.items[b]?.created_at ?? ''));
    const refs = [...d.refs, ...extra];
    const recordedIncident = incidentOfKey(d.key);
    if (refs.length === 0 && !recordedIncident && !(d.key === 'c:money' && moneyShown)) continue;
    const best = d.units[0];
    const project = d.project_id ? input.projects[d.project_id] : undefined;
    if (d.kind === 'group') {
      // A group's client is the one every item inside shares; a mix shows none.
      const ids = [...new Set(refs.map((r) => input.items[r]?.client_id ?? null))];
      d.client_id = ids.length === 1 ? ids[0] : null;
    }
    const client = d.client_id ? input.clients[d.client_id] ?? null : null;
    const internal = d.kind === 'project' && !!project?.internal;
    const site = d.kind === 'incident' && !recordedIncident ? d.key.slice('c:incident:site:'.length) : null;
    const title =
      recordedIncident ? recordedIncident.title
      : d.kind === 'incident' ? `${input.incident_sites[site!]} is down`
      : d.kind === 'admin' ? ADMIN_TITLE
      : d.kind === 'money' ? MONEY_TITLE
      : d.kind === 'group' ? madeGroups.find((g) => groupKey(g.id) === d.key)?.title ?? 'A group'
      : d.kind === 'project' ? project?.name ?? best?.line.title ?? 'A project'
      : d.kind === 'client' ? client?.name ?? best?.line.title ?? 'A client'
      : d.kind === 'deal' && !d.key.startsWith('c:deal:unit:') ? input.deals?.find((x) => `c:deal:${x.id}` === d.key)?.name ?? best?.line.title ?? 'A deal'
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
      status: d.kind === 'money' ? STATUS.go : statusOf(d.kind, best),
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
      citadel_url: d.kind === 'money' ? null : d.kind === 'deal' && !d.key.startsWith('c:deal:unit:') ? `/deals/${d.key.slice('c:deal:'.length)}` : d.kind === 'project' && d.project_id ? `/projects/${d.project_id}` : d.kind === 'client' && d.client_id ? `/clients/${d.client_id}` : taskOnly && !recordedIncident ? `/tasks/${taskOnly}` : null,
      unit_keys: d.units.map((u) => u.line.unit_key),
    });
  }

  // Task 181b9b49: the cards Mike put on Today. A pin names an item or a card; an item pins the card that holds it, or a card of
  // its own when none shows it. A pin never shows what a Not now or a Wrong hides, unless the pin came after it.
  // Pins come oldest placement first, so at an equal place the newest placement is spliced in last and shows on top.
  const pinnedAt = new Map<string, number>();
  for (const pin of input.pins ?? []) {
    const pinAt = new Date(pin.placed_at).getTime();
    /** Hidden by a Not now or a Wrong made after this pin: his newer word wins. A hide with no time counts as newer. */
    const hiddenAfterPin = (key: string) => cardHidden(key) && (hiddenSince(input.states[key]) ?? Number.POSITIVE_INFINITY) > pinAt;
    /** An item: the card that shows it, else a card of its own unless a card holding it was hidden after the pin. */
    const placeItem = (ref: string, own: string): HubContainer | undefined => {
      if (!visibleItem(ref)) return undefined;
      const shown = out.find((c) => c.item_refs.includes(ref));
      if (shown) return shown;
      const holders = [...drafts.values()].filter((d) => d.refs.includes(ref) || d.extra.includes(ref)).map((d) => d.key);
      if ([...new Set([...holders, own])].some(hiddenAfterPin)) return undefined;
      const made = itemCard(input, own, ref);
      out.push(made);
      return made;
    };
    let card: HubContainer | undefined;
    if (pin.key.startsWith('c:item:')) {
      // A one-item card pinned by its key: the item it holds, wherever it shows now, even when a later run drops it.
      card = out.find((c) => c.key === pin.key) ?? placeItem(pin.key.slice('c:item:'.length), pin.key);
    } else if (pin.key.startsWith('c:')) {
      if (cardHidden(pin.key)) continue;
      card = out.find((c) => c.key === pin.key);
      if (!card && pin.key.startsWith('c:project:')) {
        card = pinnedProjectCard(input, pin.key, visibleItem);
        if (card) out.push(card);
      }
    } else {
      card = placeItem(pin.key, `c:item:${pin.key}`);
    }
    if (!card) continue;
    pinnedAt.delete(card.key);
    pinnedAt.set(card.key, pin.place);
  }

  // Today: up to five run picks, in order; a fold that leaves fewer is never topped up (4.3). A card Mike put there stays at
  // the place he named, beyond the five (task 181b9b49).
  const runToday = out.filter((c) => c.group === 'today' && !pinnedAt.has(c.key)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const c of runToday.slice(TODAY_CAP)) c.group = 'counted';
  const today = runToday.slice(0, TODAY_CAP);
  const pinnedCards = [...pinnedAt.entries()].map(([key, place]) => ({ card: out.find((c) => c.key === key)!, place })).sort((a, b) => a.place - b.place);
  for (const { card, place } of pinnedCards) {
    card.pinned = true;
    // A site that is down stays under Needs you now; any other card goes where Mike put it.
    if (card.group === 'now' && card.kind === 'incident') continue;
    card.group = 'today';
    today.splice(Math.max(0, Math.min(place - 1, today.length)), 0, card);
  }
  today.forEach((c, i) => {
    c.today_place = i + 1;
  });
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

/** A card for one item Mike put on Today that no card shows (task 181b9b49). */
function itemCard(input: ContainerInput, key: string, ref: string): HubContainer {
  const it = input.items[ref];
  const client = it.client_id ? input.clients[it.client_id] ?? null : null;
  return {
    key, kind: 'item', title: it.title, client: client ? { id: client.id, name: client.name } : null, internal: false,
    mark: markOf('item', client, false, it.title), order: null, group: null, status: STATUS.go, move: null,
    inside: { tasks: it.type === 'task' ? 1 : 0, questions: it.type === 'question' ? 1 : 0, emails: it.type === 'email' ? 1 : 0 },
    done: null, quiet_since: null, date: it.date, person_waiting: null, new_count: input.new_refs.includes(ref) ? 1 : 0,
    item_refs: [ref], citadel_url: it.type === 'task' ? `/tasks/${ref.slice(5)}` : null, unit_keys: [],
  };
}

/** A project card Mike put on Today that the run does not hold (task 181b9b49): his work on it inside. */
function pinnedProjectCard(input: ContainerInput, key: string, visible: (ref: string) => boolean): HubContainer | undefined {
  const id = key.slice('c:project:'.length);
  const p = input.projects[id];
  if (!p) return undefined;
  const client = p.client_id ? input.clients[p.client_id] ?? null : null;
  const refs = (input.pin_project_refs?.[key] ?? []).filter(visible);
  const live = refs.map((r) => input.items[r]).filter((i): i is HubLiveItem => !!i);
  return {
    key, kind: 'project', title: p.name, client: client ? { id: client.id, name: client.name } : null, internal: p.internal,
    mark: markOf('project', client, p.internal, p.name), order: null, group: null, status: STATUS.plain, move: null,
    inside: { tasks: live.filter((i) => i.type === 'task').length, questions: live.filter((i) => i.type === 'question').length, emails: live.filter((i) => i.type === 'email').length },
    done: p.done, quiet_since: null, date: earliestDate([...live.map((i) => i.date), p.date]), person_waiting: null,
    new_count: refs.filter((r) => input.new_refs.includes(r)).length, item_refs: refs, citadel_url: `/projects/${id}`, unit_keys: [],
  };
}

/** The list a card belongs to (the count cells and `/hub/list/<key>`). */
export function listKeyOf(c: HubContainer): HubCountedCell['key'] | 'incident' {
  if (c.kind === 'incident') return 'incident';
  if (c.kind === 'deal') return 'deal';
  if (c.kind === 'project') return c.internal ? 'own' : 'clientproject';
  if (c.kind === 'emails') return 'emails';
  if (c.kind === 'money') return 'money';
  if (c.kind === 'admin') return 'admin';
  if (c.kind === 'group') return c.client ? 'client' : 'own';
  return 'client';
}

/** C's count cells, in a fixed order (5.1): cards per kind; Emails and Admin count their items. */
export function countCells(containers: HubContainer[]): HubCountedCell[] {
  const order: HubCountedCell['key'][] = ['deal', 'clientproject', 'client', 'own', 'emails', 'money', 'admin'];
  const icon: Record<HubCountedCell['key'], HubKind> = { deal: 'deal', clientproject: 'project', client: 'client', own: 'project', emails: 'emails', money: 'money', admin: 'admin' };
  return order.map((key) => {
    const of = containers.filter((c) => listKeyOf(c) === key);
    const count =
      key === 'emails' || key === 'admin' ? of.reduce((n, c) => n + c.item_refs.length, 0)
      : key === 'money' ? of.reduce((n, c) => n + (c.money?.count || c.item_refs.length), 0)
      : of.length;
    return { key, icon: icon[key], internal: key === 'own', label: COUNTED_LABEL[key], count };
  });
}
