/**
 * The project order check (project 66a6b50b; spec ~/Documents/projects/project-order-check/work/spec.md). A row in `order_checks` is one
 * task joining or leaving a project; the database trigger `order_check_membership` writes it (migration 20261220100000_order_checks), and the
 * routes under /api/order-checks read it and record the check. This file holds the shared names and the row's answer shape.
 */
import type { OrderCheck } from '@prisma/client';

export const ORDER_CHECK_CHANGES = ['joined', 'left'] as const;
export const ORDER_CHECK_STATES = ['owed', 'checked', 'void'] as const;
export const ORDER_CHECK_OUTCOMES = ['changed', 'no_change', 'setup'] as const;
/** The lane value on a row Citadel settled itself (spec 4.4). */
export const CITADEL_LANE = 'citadel';
/** The kinds of move the trigger writes in `how` (text, so a new kind needs no migration). */
export const ORDER_CHECK_HOWS = ['created', 'moved_on', 'released', 'reopened', 'undeleted', 'moved_off', 'abandoned', 'deleted', 'triaged'] as const;
/** A card in a project's setup role is never ordered against (spec 5.1 role 1, 6.3). */
export const SETUP_ROLE_TAGS = ['from-triage', 'kickoff'] as const;
/** Statuses of a card that is open work: what a leaving card can hold and what a joining card is ordered against. */
export const OPEN_TASK_STATUSES = ['not_started', 'in_progress', 'review', 'blocked'] as const;
export const REASON_MIN = 10;
export const REASON_MAX = 600;

export interface Edge {
  blocker_id: string;
  blocked_id: string;
  why?: string;
}

export interface OrderCheckView {
  id: string;
  task_id: string;
  project_id: string;
  change: 'joined' | 'left';
  how: string;
  state: 'owed' | 'checked' | 'void';
  owed_at: string;
  dependents: string[];
  blockers: string[];
  outcome: 'changed' | 'no_change' | 'setup' | null;
  reason: string | null;
  edges_added: Edge[];
  edges_removed: Edge[];
  after: Record<string, string[]> | null;
  batch_id: string | null;
  checked_at: string | null;
  checked_by_id: string | null;
  checked_lane: string | null;
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);
const edges = (v: unknown): Edge[] => (Array.isArray(v) ? (v as Edge[]) : []);

export function orderCheckView(row: OrderCheck): OrderCheckView {
  return {
    id: row.id,
    task_id: row.task_id,
    project_id: row.project_id,
    change: row.change,
    how: row.how,
    state: row.state,
    owed_at: row.owed_at.toISOString(),
    dependents: row.dependents ?? [],
    blockers: row.blockers ?? [],
    outcome: row.outcome ?? null,
    reason: row.reason ?? null,
    edges_added: edges(row.edges_added),
    edges_removed: edges(row.edges_removed),
    after: (row.after as Record<string, string[]> | null) ?? null,
    batch_id: row.batch_id ?? null,
    checked_at: iso(row.checked_at),
    checked_by_id: row.checked_by_id ?? null,
    checked_lane: row.checked_lane ?? null,
  };
}

/** A key for one edge, so repeats are found whichever list they are in. */
export const edgeKey = (e: Pick<Edge, 'blocker_id' | 'blocked_id'>): string => `${e.blocker_id.toLowerCase()}>${e.blocked_id.toLowerCase()}`;

/** True when some path of "waits on" edges loops (the project's graph after the change). */
export function hasCycle(edgesList: Array<Pick<Edge, 'blocker_id' | 'blocked_id'>>): boolean {
  const next = new Map<string, string[]>();
  for (const e of edgesList) {
    const list = next.get(e.blocked_id) ?? [];
    list.push(e.blocker_id);
    next.set(e.blocked_id, list);
  }
  const state = new Map<string, 1 | 2>(); // 1 on the path, 2 finished
  for (const start of next.keys()) {
    if (state.get(start)) continue;
    const stack: Array<{ node: string; i: number }> = [{ node: start, i: 0 }];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const outs = next.get(top.node) ?? [];
      if (top.i >= outs.length) {
        state.set(top.node, 2);
        stack.pop();
        continue;
      }
      const to = outs[top.i++];
      const s = state.get(to);
      if (s === 1) return true;
      if (!s) {
        state.set(to, 1);
        stack.push({ node: to, i: 0 });
      }
    }
  }
  return false;
}
