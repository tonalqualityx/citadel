/**
 * A tap on a question's answer button (task 2fa90cb1). Mike tapped In scope several times on a question whose card had been
 * dropped and nothing was recorded, with no message. A tap now sends the version the answer route requires, the question leaves
 * the screen as soon as the answer is recorded, and a refused tap says why on the card. Synthetic fixtures only.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import type { HubItem } from '@/lib/hub/types';
import { answerPath } from '@/lib/hooks/use-hub';

vi.mock('@/lib/contexts/task-peek-context', () => ({ useTaskPeek: () => ({ openTaskPeek: vi.fn() }) }));
type Callbacks = { onSuccess?: () => void; onError?: (e: unknown) => void };
const answer = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
vi.mock('@/lib/hooks/use-hub', async (orig) => ({
  ...(await orig<typeof import('@/lib/hooks/use-hub')>()),
  useHubAnswer: () => answer,
}));

import { HubItemRow } from '../HubItemRow';

const ROUTE = '/api/tasks/2c8ef33f-598f-454f-9ebe-e1e6108a27c3/questions/27b10346-2fc6-4254-95e0-e16f85cd12eb/answer';
const VERSION = '2026-12-17T15:04:05.000Z';

function question(over: Partial<HubItem> = {}): HubItem {
  return {
    ref: 'question:27b10346-2fc6-4254-95e0-e16f85cd12eb', type: 'question', title: 'Is the scrolling ticker inside the SOW, or extra work to quote?',
    detail: null, minutes: 5, client: 'Sample Client', project: null, from: null, received: null,
    options: [{ id: 'in_scope', label: 'In scope' }, { id: 'quote', label: 'Extra, quote it' }],
    answer_route: ROUTE, answer_version: VERSION, thread_url: null, citadel_url: null, task_id: null, bumps: 0, date: null, draft_ready: false, is_new: false,
    ...over,
  };
}

const lastCall = () => answer.mutate.mock.calls[answer.mutate.mock.calls.length - 1] as [Record<string, unknown>, Callbacks];

describe('a tap on an answer button', () => {
  beforeEach(() => answer.mutate.mockReset());

  it('sends the option with the version the answer route requires', () => {
    render(<ul><HubItemRow item={question()} /></ul>);
    fireEvent.click(screen.getByRole('button', { name: 'In scope' }));
    expect(answer.mutate).toHaveBeenCalledTimes(1);
    expect(lastCall()[0]).toEqual({ answer_route: ROUTE, answer_version: VERSION, option_id: 'in_scope' });
    expect(answerPath(ROUTE)).toBe(ROUTE.slice('/api'.length));
  });

  it('takes the question off the screen as soon as the answer is recorded', () => {
    render(<ul><HubItemRow item={question()} /></ul>);
    fireEvent.click(screen.getByRole('button', { name: 'In scope' }));
    act(() => lastCall()[1].onSuccess?.());
    expect(screen.queryByText(/scrolling ticker/)).toBeNull();
  });

  it('says on the card why a tap could not be recorded, and keeps the question there', () => {
    render(<ul><HubItemRow item={question()} /></ul>);
    fireEvent.click(screen.getByRole('button', { name: 'In scope' }));
    act(() => lastCall()[1].onError?.(new Error('That question is withdrawn.')));
    expect(screen.getByRole('alert').textContent).toBe('Your answer was not saved: That question is withdrawn. Try again, or answer it on the card.');
    expect(screen.getByText(/scrolling ticker/)).toBeTruthy();
    // The next tap clears the old message while it tries again.
    fireEvent.click(screen.getByRole('button', { name: 'Extra, quote it' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(lastCall()[0]).toMatchObject({ option_id: 'quote', answer_version: VERSION });
  });

  it('a free answer sends its text with the version too', () => {
    render(<ul><HubItemRow item={question({ options: [] })} /></ul>);
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'Inside the SOW' } });
    fireEvent.click(screen.getByRole('button', { name: /answer/i }));
    expect(lastCall()[0]).toEqual({ answer_route: ROUTE, answer_version: VERSION, text: 'Inside the SOW' });
  });
});
