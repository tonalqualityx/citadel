/**
 * The incident timeline on its inner screen (dashboard version C step 3, task 8ba05a6f; spec 9.1.3): lines in time order with who
 * and when, client emails both ways in the same column, the drafted note read as a draft for Mike with its link, and the close
 * control only on an open incident. Synthetic fixtures only.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import * as React from 'react';
import type { HubIncident } from '@/lib/hub/types';

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a>,
}));
const close = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock('@/lib/hooks/use-hub', () => ({ useCloseIncident: () => ({ mutate: close.mutate, isPending: false }) }));
vi.mock('@/lib/hooks/use-toast', () => ({ showToast: { success: vi.fn(), apiError: vi.fn() } }));

import { HubIncidentClose, HubIncidentTimeline } from '../HubIncidentTimeline';

const TZ = 'America/New_York';
const incident = (over: Partial<HubIncident> = {}): HubIncident => ({
  id: 'i1', site_id: 's1', domain: 'bakery.example.test', since: '2027-01-14T14:00:00Z', last_checked_at: null, last_check_up: false, summary: null,
  state: 'open', closed_at: null, client_name: 'Lakeside Bakery',
  timeline: [
    { id: 'e1', at: '2027-01-14T14:00:00Z', kind: 'opened', text: 'The watchdog found bakery.example.test down.', by: 'watchdog', url: null, draft: false },
    { id: 'e2', at: '2027-01-14T14:05:00Z', kind: 'email_in', text: 'Jill says the shop will not load', by: 'Jill', url: 'https://mail.google.com/mail/u/0/#all/t1', draft: false },
    { id: 'e3', at: '2027-01-14T14:10:00Z', kind: 'tried', text: 'Restarted PHP on the host', by: 'bast', url: null, draft: false },
    { id: 'e4', at: '2027-01-14T14:15:00Z', kind: 'draft_note', text: 'A note to Lakeside Bakery is drafted in your inbox', by: 'bast', url: 'https://mail.google.com/mail/u/0/#drafts?compose=m1', draft: true },
    { id: 'e5', at: '2027-01-14T14:20:00Z', kind: 'email_out', text: 'We are on it', by: 'Mike', url: null, draft: false },
  ],
  ...over,
});

describe('the incident timeline', () => {
  it('shows every line in order, with who wrote it and when', () => {
    render(<HubIncidentTimeline incident={incident()} timezone={TZ} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('data-kind'))).toEqual(['opened', 'email_in', 'tried', 'draft_note', 'email_out']);
    expect(within(rows[0]).getByText(/by the watchdog/)).toBeTruthy();
    expect(within(rows[1]).getByText('Jill says the shop will not load')).toBeTruthy();
    expect(within(rows[1]).getByText(/by Jill/)).toBeTruthy();
    expect(within(rows[1]).getByText(/9:05 am/)).toBeTruthy();
    expect(within(rows[4]).getByText(/by Mike/)).toBeTruthy();
  });

  it('the drafted note reads as a draft for Mike, with its link, never as sent', () => {
    render(<HubIncidentTimeline incident={incident()} timezone={TZ} />);
    const row = screen.getAllByRole('listitem')[3];
    expect(row.getAttribute('data-draft')).toBe('true');
    expect(within(row).getByText('A note to Lakeside Bakery is drafted in your inbox')).toBeTruthy();
    expect(within(row).getByText(/Nothing was sent/)).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Open the draft' }).getAttribute('href')).toContain('#drafts');
  });

  it('an empty timeline says so', () => {
    render(<HubIncidentTimeline incident={incident({ timeline: [] })} timezone={TZ} />);
    expect(screen.getByText('Nothing is on the timeline yet.')).toBeTruthy();
  });
});

describe('closing an incident', () => {
  it('asks once, then closes it as fixed', () => {
    render(<HubIncidentClose incident={incident()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close the incident' }));
    expect(screen.getByText('Close it, and the tasks inside it, as fixed?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close it' }));
    expect(close.mutate).toHaveBeenCalledWith({ id: 'i1', close_reason: 'fixed' }, expect.anything());
  });

  it('is not offered on a closed incident or a step 1 site card', () => {
    const { container: a } = render(<HubIncidentClose incident={incident({ state: 'closed' })} />);
    expect(a.innerHTML).toBe('');
    const { container: b } = render(<HubIncidentClose incident={incident({ id: null })} />);
    expect(b.innerHTML).toBe('');
  });
});
