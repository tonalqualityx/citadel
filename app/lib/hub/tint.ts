/**
 * The hub's kind tints (task 0160bfde): a quiet colour per kind of card, so a deal, a project and an email read apart at a
 * glance. One tint per kind, used the same way everywhere: a card or count of that kind gets a tinted ground with a full
 * hairline, and its kind icon sits in a tile of the same tint. The colours live in hub-tokens.css under [data-tint].
 * The icon and the kind's word always ride with the colour, so nothing is told by colour alone.
 */
import type { HubCountKey, HubFresh, HubItem, HubKind, HubListKey } from './types';

export type HubTint = 'incident' | 'deal' | 'project' | 'people' | 'email' | 'money' | 'task' | 'report' | 'admin';

/** Every tint, in the order a legend would list them. */
export const HUB_TINTS: readonly HubTint[] = ['incident', 'deal', 'project', 'people', 'email', 'money', 'task', 'report', 'admin'];

const CONTAINER_TINT: Record<HubKind, HubTint> = {
  incident: 'incident',
  deal: 'deal',
  project: 'project', // our own projects too: the house icon tells them apart
  client: 'people',
  person: 'people', // a sender with no client is the same kind of card as a client's: someone talking to us
  item: 'task', // a lone item's card is a to-do
  admin: 'admin',
  emails: 'email',
  money: 'money',
  group: 'project', // a hand-made bundle reads like a project: several pieces of one piece of work
};

/** The tint of a card (container) kind. */
export function containerTint(kind: HubKind): HubTint {
  return CONTAINER_TINT[kind];
}

const ITEM_TINT: Record<HubItem['type'], HubTint> = {
  task: 'task',
  question: 'task', // a question is a thing for him to do inside Citadel
  email: 'email',
  report: 'report',
  note: 'task',
};

/** The tint of a row inside a card. A site row (an incident's site, ref `site:<id>`) takes the incident's tint. */
export function itemTint(item: Pick<HubItem, 'type' | 'ref'>): HubTint {
  if (item.ref.startsWith('site:')) return 'incident';
  return ITEM_TINT[item.type];
}

const FRESH_TINT: Record<HubFresh['kind'], HubTint> = { task: 'task', question: 'task', report: 'report', arrival: 'email' };

/** The tint of a row in the New spot. */
export function freshTint(kind: HubFresh['kind']): HubTint {
  return FRESH_TINT[kind];
}

const COUNT_TINT: Record<HubCountKey, HubTint | null> = {
  ready_to_invoice: 'money',
  owed: 'money',
  sales: 'deal',
  projects: 'project',
  agents: null,
};

/** The tint of a count card at the top, or null when it is no kind of card (the agents count). */
export function countTint(key: HubCountKey): HubTint | null {
  return COUNT_TINT[key];
}

const LIST_KIND: Record<HubListKey, { kind: HubKind; internal: boolean } | null> = {
  deal: { kind: 'deal', internal: false },
  clientproject: { kind: 'project', internal: false },
  client: { kind: 'client', internal: false },
  own: { kind: 'project', internal: true },
  emails: { kind: 'emails', internal: false },
  admin: { kind: 'admin', internal: false },
  money: { kind: 'money', internal: false },
  incident: { kind: 'incident', internal: false },
  projects: { kind: 'project', internal: false },
  new: null, // the New spot mixes kinds: each line carries its own tint
};

/** The kind a list screen (`/hub/list/<key>`) holds, for its heading's tile, or null when it mixes kinds. */
export function listKind(key: HubListKey): { kind: HubKind; internal: boolean } | null {
  return LIST_KIND[key] ?? null;
}
