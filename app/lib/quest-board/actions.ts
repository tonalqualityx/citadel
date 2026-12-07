import { QUEST_COPY } from './copy';
import type { AskKind, QuestAction, QuestCard, QuestLink } from './types';
import { REOPEN_WINDOW_MS } from './types';

/**
 * A card's buttons (task 95cfe4ed; spec 3.17), filled server side so every version shows the same buttons in the same order.
 * The ids are what the screen switches on; the work itself (answering, approving, sending) goes to the existing endpoint first,
 * then the screen posts the board act (3.6).
 *
 *   open emergency          handled, not_emergency, then the card's own buttons
 *   Triage card             open, talk
 *   decide with options     one answer per option (option_id), talk
 *   answer (a question)     answer (needs_text), talk
 *   review                  accept, reject (needs_text), talk
 *   send with a draft       send, send_short (when there is a short draft), open, talk
 *   send otherwise          open, done, talk
 *   do, read                done, open, talk
 *   every open card         not_today (open only), tomorrow, last
 *   finished by Mike        reopen, for ten minutes (the undo of a mistaken finish)
 * `open` appears only when the card has a link; it opens the first one.
 */

export interface ActionInput {
  state: 'open' | 'not_today' | 'finished';
  emergency: boolean;
  ask_kind: AskKind;
  ref_kind: 'task' | 'question' | 'note' | 'home';
  task_status: string | null;
  question: { state: string; options: { id: string; label: string }[]; recommended_option_id?: string | null } | null;
  send: QuestCard['send'];
  links: readonly QuestLink[];
  finished_by: string | null;
  finished_at: Date | null;
  now: Date;
}

const A = QUEST_COPY.actions;

function open(links: readonly QuestLink[]): QuestAction[] {
  return links.length ? [{ id: 'open', label: A.open, href: links[0].href }] : [];
}

const talk: QuestAction = { id: 'talk', label: A.talk };
const done: QuestAction = { id: 'done', label: A.done };

function ownButtons(i: ActionInput): QuestAction[] {
  if (i.task_status === 'triage') return [...open(i.links), talk];
  const q = i.ref_kind === 'question' ? i.question : null;
  switch (i.ask_kind) {
    case 'decide':
    case 'answer':
      if (q && q.state === 'open' && q.options.length > 0) {
        return [...q.options.map((o) => ({ id: 'answer', label: o.label, option_id: o.id, ...(o.id === q.recommended_option_id ? { recommended: true } : {}) })), talk];
      }
      if (q && q.state === 'open') return [{ id: 'answer', label: A.answer, needs_text: true }, talk];
      return [done, ...open(i.links), talk];
    case 'review':
      return [{ id: 'accept', label: A.accept }, { id: 'reject', label: A.reject, needs_text: true }, talk];
    case 'send':
      if (i.send) {
        return [
          ...(i.send.draft_id ? [{ id: 'send', label: A.send }] : []),
          ...(i.send.short_draft_id ? [{ id: 'send_short', label: A.send_short }] : []),
          ...open(i.links),
          talk,
        ];
      }
      return [...open(i.links), done, talk];
    case 'do':
    case 'read':
    default:
      return [done, ...open(i.links), talk];
  }
}

export function actionsFor(i: ActionInput): QuestAction[] {
  if (i.state === 'finished') {
    const recent = i.finished_by === 'mike' && i.finished_at !== null && i.now.getTime() - i.finished_at.getTime() <= REOPEN_WINDOW_MS;
    return recent ? [{ id: 'reopen', label: A.reopen }] : [];
  }
  const out: QuestAction[] = [];
  if (i.emergency) out.push({ id: 'handled', label: A.handled }, { id: 'not_emergency', label: A.not_emergency });
  out.push(...ownButtons(i));
  if (i.state === 'open') out.push({ id: 'not_today', label: A.not_today });
  out.push({ id: 'tomorrow', label: A.tomorrow });
  return out;
}
