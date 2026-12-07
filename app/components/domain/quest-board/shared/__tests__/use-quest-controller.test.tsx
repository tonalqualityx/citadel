import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { QuestCard } from '@/lib/quest-board/types';
import { QUEST_SCREEN_COPY } from '@/lib/quest-board/copy';
import { QUESTION_CHANGED_MESSAGE, questionAnswerSchema } from '@/lib/tasks/question-context';

/**
 * What a tap does (task e9886593; spec 3.6, 3.12, 3.17): the work first, then the board act, a celebration on a finish and
 * the bigger one when the tap clears the board. A failed call shows a toast and leaves the card as it was.
 */

const mocks = vi.hoisted(() => ({
  act: vi.fn(),
  pick: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  send: vi.fn(),
  toastError: vi.fn(),
  toastPlainError: vi.fn(),
  toastSuccess: vi.fn(),
  refresh: vi.fn(),
  talkAbout: vi.fn(),
}));

vi.mock('@/lib/hooks/use-quest-board', () => ({
  useQuestAct: () => ({ mutateAsync: mocks.act }),
  useQuestPick: () => ({ mutateAsync: mocks.pick }),
  useQuestBoardRefresh: () => mocks.refresh,
}));
vi.mock('@/lib/hooks/use-auth', () => ({ useAuth: () => ({ user: { id: 'mike' } }) }));
vi.mock('@/lib/hooks/use-home', () => ({ postHomeSend: mocks.send }));
vi.mock('@/lib/api/client', () => ({ apiClient: { get: mocks.get, post: mocks.post, patch: mocks.patch } }));
vi.mock('@/lib/hooks/use-toast', () => ({ showToast: { apiError: mocks.toastError, error: mocks.toastPlainError, success: mocks.toastSuccess } }));
vi.mock('@/components/domain/bast-chat/BastChatProvider', () => ({ useBastChatShell: () => ({ talkAbout: mocks.talkAbout }) }));

import { useQuestController } from '../use-quest-controller';

function card(over: Partial<QuestCard> = {}): QuestCard {
  return {
    id: 'item-1', ref_key: 'task:t1', slot: 'open', state: 'open', title: 'Do the thing', reason: null, ask_kind: 'do', minutes: 15,
    size_words: 'About 15 minutes', client: null, project: null, site: null,
    picture: { kind: 'icon', url: null, url_dark: null, icon: 'Building2', tint: '--quest-tint-0', alt: '' },
    links: [], actions: [], emergency: null, talk_requested: false, send: null, due: null, finished: null, group: null, unit_key: null,
    source: { task_id: 't1', question_id: null, question_version: null, question_project_id: null, task_status: 'in_progress', review_of_task_id: null }, question: null, email: null,
    ...over,
  };
}

const finisher = { id: 'f1', text: '' };
const line = { id: 'c1', text: 'Another one down, Reshi.' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ task: { id: 't1', status: 'in_progress', assignee_id: 'someone-else', needs_review: false, approved: false } });
  mocks.pick.mockImplementation(async (b: { event: string }) => (b.event === 'finish' ? { finisher, celebration: line } : { finisher: null, celebration: { id: 'big', text: 'Board cleared, go outside.' } }));
});

describe('useQuestController', () => {
  it('finishes with the picked ids and shows the card celebration', async () => {
    mocks.act.mockResolvedValue({ board_cleared: false });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(card(), { id: 'done', label: 'Done' }));
    expect(mocks.act).toHaveBeenCalledWith({ itemId: 'item-1', action: 'finish', outcome: 'done', finisher_id: 'f1', celebration_id: 'c1' });
    // Someone else's task is left alone: only the board card finishes.
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(result.current.celebration).toMatchObject({ entry: line, big: false });
  });

  it('closes his own task before the card', async () => {
    mocks.get.mockResolvedValue({ task: { id: 't1', status: 'in_progress', assignee_id: 'mike', needs_review: false, approved: false } });
    mocks.act.mockResolvedValue({ board_cleared: false });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(card(), { id: 'done', label: 'Done' }));
    expect(mocks.patch).toHaveBeenCalledWith('/tasks/t1', { status: 'done' });
  });

  it('asks for the bigger celebration when the tap clears the board', async () => {
    mocks.act.mockResolvedValue({ board_cleared: true });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(card(), { id: 'done', label: 'Done' }));
    expect(mocks.pick).toHaveBeenLastCalledWith({ event: 'board_cleared' });
    expect(result.current.celebration).toMatchObject({ entry: { id: 'big' }, big: true });
  });

  it('Handled is a finishing tap: it picks a finisher, keeps the emergency outcome and celebrates', async () => {
    mocks.act.mockResolvedValue({ board_cleared: false });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(card({ slot: 'emergency' }), { id: 'handled', label: 'Handled' }));
    expect(mocks.pick).toHaveBeenCalledWith({ event: 'finish', item_id: 'item-1' });
    expect(mocks.act).toHaveBeenCalledWith({ itemId: 'item-1', action: 'handled', finisher_id: 'f1', celebration_id: 'c1' });
    expect(result.current.celebration).toMatchObject({ entry: line, big: false });
  });

  it('still finishes when the pool cannot answer, with no ids and no celebration', async () => {
    mocks.pick.mockRejectedValue(new Error('pool down'));
    mocks.act.mockResolvedValue({ board_cleared: false });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(card(), { id: 'done', label: 'Done' }));
    expect(mocks.act).toHaveBeenCalledWith({ itemId: 'item-1', action: 'finish', outcome: 'done' });
    expect(result.current.celebration).toBeNull();
  });

  it('approves a review awaiting approval, then finishes it accepted', async () => {
    mocks.get.mockResolvedValue({ task: { id: 't1', status: 'review', assignee_id: 'bast', needs_review: true, approved: false } });
    mocks.act.mockResolvedValue({ board_cleared: false });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(card({ ask_kind: 'review' }), { id: 'accept', label: 'Accept' }));
    expect(mocks.patch).toHaveBeenCalledWith('/tasks/t1', { approved: true });
    expect(mocks.act).toHaveBeenCalledWith(expect.objectContaining({ action: 'finish', outcome: 'accepted' }));
  });

  it('asks for words before sending work back, then comments on the work under review', async () => {
    mocks.act.mockResolvedValue({ board_cleared: false });
    const c = card({ ask_kind: 'review', source: { task_id: 't1', question_id: null, question_version: null, question_project_id: null, task_status: 'review', review_of_task_id: 'work-9' } });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(c, { id: 'reject', label: 'Send it back', needs_text: true }));
    expect(result.current.textAsk?.action.id).toBe('reject');
    expect(mocks.post).not.toHaveBeenCalled();
    await act(() => result.current.submitText('The photo is wrong.'));
    expect(mocks.post).toHaveBeenCalledWith('/tasks/work-9/comments', { content: 'The photo is wrong.', is_internal: true });
    expect(mocks.act).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'rejected' }));
  });

  const VERSION = '2026-12-07T15:02:11.123Z';
  const decide = (version: string | null = VERSION) =>
    card({ ask_kind: 'decide', source: { task_id: 't1', question_id: 'q1', question_version: version, question_project_id: null, task_status: 'in_progress', review_of_task_id: null } });

  it('answers a question by its option with the version the board read, then finishes it answered', async () => {
    mocks.act.mockResolvedValue({ board_cleared: false });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(decide(), { id: 'answer', label: 'Yes', option_id: 'yes' }));
    expect(mocks.post).toHaveBeenCalledWith('/tasks/t1/questions/q1/answer', { option_id: 'yes', version: VERSION });
    expect(mocks.act).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'answered' }));
  });

  it('sends a body the real answer endpoint schema accepts, for an option tap and a written answer (task 747b5073)', async () => {
    mocks.act.mockResolvedValue({ board_cleared: false });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(decide(), { id: 'answer', label: 'I give it', option_id: 'a' }));
    await act(() => result.current.run(decide(), { id: 'answer', label: 'Something else', needs_text: true }));
    await act(() => result.current.submitText('Record a walkthrough.'));
    const bodies = mocks.post.mock.calls.filter((c) => String(c[0]).endsWith('/answer')).map((c) => c[1]);
    expect(bodies).toHaveLength(2);
    for (const b of bodies) expect(questionAnswerSchema.safeParse(b).success).toBe(true);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('posts a project question tap (no task) to its project answer endpoint with the version (task 8a62999e)', async () => {
    mocks.act.mockResolvedValue({ board_cleared: false });
    const pq = card({
      ref_key: 'question:q9', ask_kind: 'decide',
      source: { task_id: null, question_id: 'q9', question_version: VERSION, question_project_id: 'p1', task_status: null, review_of_task_id: null },
    });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(pq, { id: 'answer', label: 'From the printer', option_id: 'printer' }));
    expect(mocks.post).toHaveBeenCalledWith('/projects/p1/questions/q9/answer', { option_id: 'printer', version: VERSION });
    expect(questionAnswerSchema.safeParse(mocks.post.mock.calls[0][1]).success).toBe(true);
    expect(mocks.act).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'answered' }));
  });

  it('says plainly when the question changed since the board loaded, reads the board again and leaves the card open', async () => {
    mocks.post.mockRejectedValue(new Error(QUESTION_CHANGED_MESSAGE));
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(decide(), { id: 'answer', label: 'Yes', option_id: 'yes' }));
    expect(mocks.toastPlainError).toHaveBeenCalledWith(QUEST_SCREEN_COPY.toast.questionChanged);
    expect(mocks.refresh).toHaveBeenCalled();
    expect(mocks.act).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('never posts an answer without a version: it reads the board again instead', async () => {
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(decide(null), { id: 'answer', label: 'Yes', option_id: 'yes' }));
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalled();
    expect(mocks.act).not.toHaveBeenCalled();
  });

  it('sends the chosen draft through the home send, and a refused send leaves the card open', async () => {
    mocks.send.mockRejectedValue(new Error('That draft changed. Open it to check.'));
    const c = card({ ask_kind: 'send', send: { item_key: 'thread:x', draft_id: 'd1', short_draft_id: 'd2' } });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(c, { id: 'send_short', label: 'Send the short one' }));
    expect(mocks.send).toHaveBeenCalledWith({ item_key: 'thread:x', draft_id: 'd2' });
    expect(mocks.act).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalled();
  });

  it('moves a card with Not today and Tomorrow and records Talk it through', async () => {
    mocks.act.mockResolvedValue({ board_cleared: false });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(card(), { id: 'not_today', label: 'Not today' }));
    await act(() => result.current.run(card(), { id: 'tomorrow', label: 'Tomorrow' }));
    await act(() => result.current.run(card(), { id: 'talk', label: 'Talk it through' }));
    expect(mocks.act.mock.calls.map((c) => c[0].action)).toEqual(['not_today', 'tomorrow', 'talk']);
    expect(mocks.talkAbout).not.toHaveBeenCalled();
  });

  it('opens the card own chat for Talk it through on a Triage card', async () => {
    mocks.act.mockResolvedValue({ board_cleared: false });
    const t = card({ source: { task_id: '0b0055a1-97c6-4934-832f-3ac09a7f021b', question_id: null, question_version: null, question_project_id: null, task_status: 'triage', review_of_task_id: null } });
    const { result } = renderHook(() => useQuestController());
    await act(() => result.current.run(t, { id: 'talk', label: 'Talk it through' }));
    expect(mocks.talkAbout).toHaveBeenCalledWith(expect.objectContaining({ task_id: '0b0055a1-97c6-4934-832f-3ac09a7f021b', own_conversation: true }));
    expect(mocks.act).toHaveBeenCalledWith({ itemId: 'item-1', action: 'talk' });
  });
});
