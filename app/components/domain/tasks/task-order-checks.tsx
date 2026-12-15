'use client';

import * as React from 'react';
import Link from 'next/link';
import { ListOrdered } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

/**
 * The card's order checks (project order check, spec 6.5): one line per row, newest first. When, who (or "Citadel"), whether the card joined
 * or left the project, the outcome in words, and the reason. Edges link to the tasks they name. Read only.
 */
export interface TaskOrderCheckEdge {
  blocker_id: string;
  blocked_id: string;
  why?: string;
}

export interface TaskOrderCheck {
  id: string;
  task_id: string;
  change: 'joined' | 'left';
  how: string;
  state: 'owed' | 'checked' | 'void';
  owed_at: string;
  outcome: 'changed' | 'no_change' | 'setup' | null;
  reason: string | null;
  edges_added: TaskOrderCheckEdge[];
  edges_removed: TaskOrderCheckEdge[];
  checked_at: string | null;
  checked_lane: string | null;
  checked_by: { id: string; name: string } | null;
  titles: Record<string, string>;
}

const HOW_WORDS: Record<string, string> = {
  created: 'was created on the project',
  moved_on: 'was moved onto the project',
  released: 'joined the project from Triage',
  reopened: 'was reopened on the project',
  undeleted: 'was restored to the project',
  moved_off: 'was moved off the project',
  abandoned: 'was abandoned',
  deleted: 'was deleted',
  triaged: 'went back to Triage',
};

/** What happened to the card, in words. */
export function orderCheckChangeWords(row: Pick<TaskOrderCheck, 'change' | 'how'>): string {
  return HOW_WORDS[row.how] ?? (row.change === 'joined' ? 'joined the project' : 'left the project');
}

/** Who settled it: the person or agent, or Citadel when it was a fact. */
export function orderCheckWho(row: Pick<TaskOrderCheck, 'checked_by' | 'checked_lane'>): string {
  if (row.checked_by) return row.checked_by.name;
  if (row.checked_lane === 'citadel') return 'Citadel';
  return 'Unknown';
}

export type EdgePart = { kind: 'text'; text: string } | { kind: 'task'; id: string; title: string };

/** One edge as words, from this card's point of view: "now waits on X", "X now waits on this card", "X no longer waits on Y". */
export function edgeParts(edge: TaskOrderCheckEdge, cardId: string, titles: Record<string, string>, removed: boolean): EdgePart[] {
  const task = (id: string): EdgePart => ({ kind: 'task', id, title: titles[id] ?? 'a task' });
  const verb = removed ? 'no longer waits on' : 'now waits on';
  if (edge.blocked_id === cardId) return [{ kind: 'text', text: `This card ${verb} ` }, task(edge.blocker_id)];
  if (edge.blocker_id === cardId) return [task(edge.blocked_id), { kind: 'text', text: ` ${verb} this card` }];
  return [task(edge.blocked_id), { kind: 'text', text: ` ${verb} ` }, task(edge.blocker_id)];
}

/** The outcome in words when there are no edges to list. */
export function orderCheckOutcomeWords(row: Pick<TaskOrderCheck, 'state' | 'outcome' | 'owed_at'>, when: (iso: string) => string): string | null {
  if (row.state === 'owed') return `Order check owed since ${when(row.owed_at)}`;
  if (row.state === 'void') return 'No check needed';
  if (row.outcome === 'setup') return 'Set in order when the project was set up';
  if (row.outcome === 'no_change') return 'No change';
  return null;
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function TaskOrderChecks({ checks }: { checks: TaskOrderCheck[] }) {
  if (!checks || checks.length === 0) return null;
  return (
    <Card className="rounded-none">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <ListOrdered className="h-4 w-4 text-text-sub" />
          Order check
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {checks.map((row) => {
          const outcome = orderCheckOutcomeWords(row, formatWhen);
          const edges = [
            ...row.edges_added.map((e) => ({ e, removed: false })),
            ...row.edges_removed.map((e) => ({ e, removed: true })),
          ];
          return (
            <div key={row.id} className="border border-border p-3 text-sm space-y-1" data-testid="order-check-line">
              <div className="flex flex-wrap items-center gap-2 text-text-sub">
                <span>{formatWhen(row.checked_at ?? row.owed_at)}</span>
                <span>·</span>
                <span>{row.state === 'owed' ? 'Not checked yet' : orderCheckWho(row)}</span>
                <span>·</span>
                <span>This card {orderCheckChangeWords(row)}</span>
                {row.state === 'owed' && <Badge variant="warning">Owed</Badge>}
              </div>
              {outcome && <div className="text-text-main">{outcome}</div>}
              {edges.map(({ e, removed }) => (
                <div key={`${removed ? 'r' : 'a'}-${e.blocker_id}-${e.blocked_id}`} className="text-text-main">
                  {edgeParts(e, row.task_id, row.titles, removed).map((p, i) =>
                    p.kind === 'text' ? (
                      <span key={i}>{p.text}</span>
                    ) : (
                      <Link key={i} href={`/tasks/${p.id}`} className="underline hover:text-primary">
                        {p.title}
                      </Link>
                    ),
                  )}
                </div>
              ))}
              {row.reason && <div className="text-text-sub">{row.reason}</div>}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
