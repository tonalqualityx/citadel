'use client';

import { useCallback, useRef, useState } from 'react';
import { apiClient } from '@/lib/api/client';
import { useAuth } from '@/lib/hooks/use-auth';
import { postHomeSend } from '@/lib/hooks/use-home';
import { useQuestAct, useQuestBoardRefresh, useQuestPick } from '@/lib/hooks/use-quest-board';
import { showToast } from '@/lib/hooks/use-toast';
import { QUEST_SCREEN_COPY } from '@/lib/quest-board/copy';
import { QUESTION_CHANGED_MESSAGE, type QuestionAnswerBody } from '@/lib/tasks/question-context';
import type { QuestFlourishEntry } from '@/lib/quest-board/pool/format';
import type { FinishOutcome, QuestAction, QuestCard } from '@/lib/quest-board/types';
import { useBastChatShell } from '@/components/domain/bast-chat/BastChatProvider';
import { cardTalk, openTriageConversation } from '@/components/domain/home/triage-talk';

/**
 * What a tap on a Quest Board button does (task e9886593; spec 3.6, 3.12, 3.17). Every version calls run(card, action)
 * and draws the result; none of them talks to the API itself, so the same tap does the same thing on every version.
 *
 * The work goes to its existing endpoint first (answer the question, approve, comment, send), then the board act records
 * it. A finish asks the pool for a finisher and maybe a celebration, stores their ids with the finish, and shows the
 * celebration; the tap that clears the board asks for the bigger one. A failed call shows a toast and leaves the card as
 * it was: the board in the cache is only ever the board the server answered.
 */

const C = QUEST_SCREEN_COPY;

export interface QuestCelebrationState {
  entry: Pick<QuestFlourishEntry, 'id' | 'text'>;
  big: boolean;
  key: number;
}

export interface QuestTextAsk {
  card: QuestCard;
  action: QuestAction;
}

interface TaskLite {
  id: string;
  status: string | null;
  assignee_id: string | null;
  needs_review: boolean | null;
  approved: boolean | null;
}

async function readTask(id: string): Promise<TaskLite | null> {
  try {
    const res = await apiClient.get<{ task?: TaskLite } & Partial<TaskLite>>(`/tasks/${id}`);
    const t = (res.task ?? res) as TaskLite;
    return t && t.id ? t : null;
  } catch {
    return null;
  }
}

export function useQuestController() {
  const act = useQuestAct();
  const pick = useQuestPick();
  const refreshBoard = useQuestBoardRefresh();
  const { user } = useAuth();
  const shell = useBastChatShell();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [celebration, setCelebration] = useState<QuestCelebrationState | null>(null);
  const [textAsk, setTextAsk] = useState<QuestTextAsk | null>(null);
  /** The card whose details box is open (task c7bf76df), by id so the box always shows the card as the board now has it. */
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const seq = useRef(0);
  const userId = user?.id ?? null;

  const celebrate = useCallback((entry: Pick<QuestFlourishEntry, 'id' | 'text'> | null | undefined, big: boolean) => {
    if (!entry || !entry.text.trim()) return;
    seq.current += 1;
    setCelebration({ entry, big, key: seq.current });
  }, []);

  const finish = useCallback(
    async (card: QuestCard, outcome: FinishOutcome, action: 'finish' | 'handled' = 'finish') => {
      let finisherId: string | undefined;
      let line: QuestFlourishEntry | null = null;
      try {
        const p = await pick.mutateAsync({ event: 'finish', item_id: card.id });
        finisherId = p.finisher?.id;
        line = p.celebration;
      } catch {
        // The pool is decorative: a failed pick never stops the finish (the card then wears its stable finisher).
      }
      const res = await act.mutateAsync({
        itemId: card.id,
        action,
        ...(action === 'finish' ? { outcome } : {}),
        ...(finisherId ? { finisher_id: finisherId } : {}),
        ...(line ? { celebration_id: line.id } : {}),
      });
      if (res.board_cleared) {
        try {
          const big = await pick.mutateAsync({ event: 'board_cleared' });
          celebrate(big.celebration ?? line, true);
        } catch {
          celebrate(line, true);
        }
      } else {
        celebrate(line, false);
      }
    },
    [act, pick, celebrate],
  );

  const boardAct = useCallback(
    (card: QuestCard, action: 'not_today' | 'tomorrow' | 'not_emergency' | 'talk' | 'reopen') =>
      act.mutateAsync({ itemId: card.id, action }),
    [act],
  );

  /** Mike's own task is closed with the card; anyone else's task is left alone and only the board card finishes. */
  const closeOwnTask = useCallback(
    async (taskId: string | null) => {
      if (!taskId || !userId) return;
      const t = await readTask(taskId);
      if (t && t.assignee_id === userId && t.status !== 'done') {
        await apiClient.patch(`/tasks/${taskId}`, { status: 'done' });
      }
    },
    [userId],
  );

  /** The question changed after the board read it: say so plainly and read the board again; the card stays open. */
  const questionChanged = useCallback(async () => {
    showToast.error(C.toast.questionChanged);
    try {
      await refreshBoard();
    } catch {
      // the poll reads it again shortly
    }
  }, [refreshBoard]);

  const doRun = useCallback(
    async (card: QuestCard, action: QuestAction, text?: string) => {
      const taskId = card.source.task_id;
      const questionId = card.source.question_id;
      switch (action.id) {
        case 'handled':
          await finish(card, 'handled', 'handled');
          return;
        case 'not_emergency':
          await boardAct(card, 'not_emergency');
          showToast.success(C.toast.notEmergency);
          return;
        case 'not_today':
          await boardAct(card, 'not_today');
          showToast.success(C.toast.notToday);
          return;
        case 'tomorrow':
          await boardAct(card, 'tomorrow');
          showToast.success(C.toast.tomorrow);
          return;
        case 'reopen':
          await boardAct(card, 'reopen');
          return;
        case 'talk': {
          if (card.source.task_status === 'triage' && taskId) {
            openTriageConversation(cardTalk({ task_id: taskId, title: card.title }), (x) => shell.talkAbout(x));
          } else {
            showToast.success(C.toast.talk);
          }
          await boardAct(card, 'talk');
          return;
        }
        case 'answer': {
          // A card question answers on its task; a project question has no task and answers on its project (task 8a62999e).
          const projectId = card.source.question_project_id;
          const answerPath = questionId
            ? taskId
              ? `/tasks/${taskId}/questions/${questionId}/answer`
              : projectId
                ? `/projects/${projectId}/questions/${questionId}/answer`
                : null
            : null;
          if (!answerPath) {
            await finish(card, 'answered');
            return;
          }
          if (action.needs_text && !text) {
            setTextAsk({ card, action });
            return;
          }
          const version = card.source.question_version;
          if (!version) {
            // A board read before cards carried the version: read it again so the next tap has one.
            await questionChanged();
            return;
          }
          const body: QuestionAnswerBody = action.option_id ? { option_id: action.option_id, version } : { text: text ?? '', version };
          try {
            await apiClient.post(answerPath, body);
          } catch (e) {
            if (e instanceof Error && e.message === QUESTION_CHANGED_MESSAGE) {
              await questionChanged();
              return;
            }
            throw e;
          }
          await finish(card, 'answered');
          return;
        }
        case 'accept': {
          if (taskId) {
            const t = await readTask(taskId);
            if (t && t.needs_review && !t.approved) await apiClient.patch(`/tasks/${taskId}`, { approved: true });
            else if (t && userId && t.assignee_id === userId && t.status !== 'done') await apiClient.patch(`/tasks/${taskId}`, { status: 'done' });
          }
          await finish(card, 'accepted');
          return;
        }
        case 'reject': {
          if (!text) {
            setTextAsk({ card, action });
            return;
          }
          const target = card.source.review_of_task_id ?? taskId;
          if (target) await apiClient.post(`/tasks/${target}/comments`, { content: text, is_internal: true });
          await finish(card, 'rejected');
          return;
        }
        case 'send':
        case 'send_short': {
          const draftId = action.id === 'send' ? card.send?.draft_id : card.send?.short_draft_id;
          if (!card.send || !draftId) return;
          const res = await postHomeSend({ item_key: card.send.item_key, draft_id: draftId });
          if (res.message) showToast.success(res.message);
          await finish(card, 'sent');
          return;
        }
        case 'done': {
          if (card.ask_kind === 'send') {
            await finish(card, 'sent');
            return;
          }
          await closeOwnTask(taskId);
          await finish(card, 'done');
          return;
        }
        default:
          return;
      }
    },
    [boardAct, closeOwnTask, finish, questionChanged, shell, userId],
  );

  const run = useCallback(
    async (card: QuestCard, action: QuestAction, text?: string) => {
      if (action.id === 'open' || busyId) return;
      setBusyId(card.id);
      try {
        await doRun(card, action, text);
      } catch (error) {
        showToast.apiError(error, C.toast.failed);
      } finally {
        setBusyId(null);
      }
    },
    [busyId, doRun],
  );

  const submitText = useCallback(
    async (text: string) => {
      const ask = textAsk;
      if (!ask || !text.trim()) return;
      setTextAsk(null);
      await run(ask.card, ask.action, text.trim());
    },
    [run, textAsk],
  );

  return {
    run,
    busyId,
    celebration,
    clearCelebration: () => setCelebration(null),
    textAsk,
    submitText,
    cancelText: () => setTextAsk(null),
    detailsId,
    openDetails: (card: QuestCard) => setDetailsId(card.id),
    closeDetails: () => setDetailsId(null),
  };
}

export type QuestController = ReturnType<typeof useQuestController>;
