/**
 * Classification edges of ladder v2 (spec ~/Documents/projects/priority-rework/spec.md 7.2; task 6f6fe575).
 */
import { describe, it, expect } from 'vitest';
import { classifyItem, isCrisis, isFinishStep } from '../classify';
import { RUNGS } from '../rules';
import { item } from './fixtures/scenarios';

const NOW = new Date('2026-12-15T14:00:00.000Z');
const ctx = { now: NOW, project: null, upcoming_meeting_emails: new Set<string>() };

describe('classifyItem', () => {
  it('an exposed key for an easy-to-abuse service is a risk cut (fix 2)', () => {
    const i = item(80, 'A', { title: 'Rotate the exposed SendGrid key', minutes: 10, facts: { internal: true } });
    expect(classifyItem(i, ctx).rung).toBe('risk_cut');
  });

  it('a token on an internal tool is other internal work, not a risk cut (fix 2)', () => {
    const i = item(80, 'B', { title: 'Move the dashboard token into the settings file', minutes: 10, facts: { internal: true } });
    expect(classifyItem(i, ctx).rung).toBe('internal_other');
  });

  it('a priority tag overrides the signals', () => {
    const i = item(80, 'C', { title: 'Rotate the exposed SendGrid key', minutes: 10, tags: ['priority:long_bet'], facts: { internal: true } });
    expect(classifyItem(i, ctx).rung).toBe('long_bet');
  });

  it('an internal card still for 60 days or more is clutter', () => {
    const i = item(80, 'D', { title: 'Tidy the old notes folder', created_at: '2026-09-01T15:00:00.000Z', minutes: 15, facts: { internal: true } });
    expect(classifyItem(i, ctx).rung).toBe('clutter');
  });
});

describe('the fixes from the second check', () => {
  it('a card that blocks a staff member\'s open task is a person blocked, even with no person on the card (spec 7.2)', () => {
    const i = item(81, 'A', { title: 'Pick the hero photo for the About page', minutes: 10, facts: { blocking_staff: true, internal: true } });
    expect(classifyItem(i, ctx).rung).toBe('person_blocked');
  });

  it('a project whose open work is only a client approval and a launch step is at its finish (spec 7.6)', () => {
    const project = { project_id: 'p', name: 'Big build', client_id: 'trinity', money: { amount: 4500, basis: 'scheduled_invoice' as const, at_finish: true }, last_movement_at: null, waits_on: { who: 'nobody' as const, name: null, since: null }, open_task_count: 4, only_finish_left: true };
    const i = item(81, 'B', { title: 'Look over the staged store', client_id: 'trinity', project_id: 'p', minutes: 30, facts: { client_name: 'Trinity' } });
    expect(classifyItem(i, { ...ctx, project }).rung).toBe('finish_step');
    expect(classifyItem(i, { ...ctx, project: { ...project, only_finish_left: false } }).rung).not.toBe('finish_step');
  });
});

describe('alert emails are not a client waiting', () => {
  it('a task made from a WPMU DEV alert email, with no contact asking, is maintenance', () => {
    const i = item(82, 'A', { title: 'Griswoldcontrols.com: re-enable the disabled updates in WPMU DEV (1 alert)', client_id: 'griswold', site_id: 'griswold-site', minutes: 10, tags: ['wp-care'], person: { key: 'client:griswold', name: 'Griswold', type: 'contact' }, facts: { task_source: 'email', client_name: 'Griswold' } });
    expect(classifyItem(i, ctx).rung).toBe('maintenance');
  });

  it('a task made from a client\'s email is still a client waiting', () => {
    const i = item(82, 'B', { title: 'Change the phone number in the footer', client_id: 'griswold', minutes: 10, person: { key: 'client:griswold', name: 'Griswold', type: 'contact' }, facts: { task_source: 'email', client_name: 'Griswold' } });
    expect(classifyItem(i, ctx).rung).toBe('client_waiting');
    const asked = item(82, 'C', { title: 'Run the plugin updates before the sale', client_id: 'griswold', minutes: 10, facts: { task_source: 'email', requested_by_contact: true, client_name: 'Griswold' } });
    expect(classifyItem(asked, ctx).rung).toBe('client_waiting');
  });
});

describe('the two rungs Dox set on 2026-12-07 (scenarios 4 and 10)', () => {
  it('proactive work the client has now raised is client_raised, not client_waiting (scenario 4)', () => {
    const i = item(83, 'A', { ref: 'thread:s83-a', source: 'thread', title: 'Reply to Lifeline: spam came through the form', client_id: 'lifeline', minutes: 10, tags: ['client-raised'], person: { key: 'contact:l', name: 'Lifeline', type: 'contact' }, facts: { client_name: 'Lifeline' } });
    expect(classifyItem(i, ctx).rung).toBe('client_raised');
    const owed = item(83, 'B', { ref: 'thread:s83-b', source: 'thread', title: 'Reply to Lifeline: the new hours', client_id: 'lifeline', minutes: 10, person: { key: 'contact:l', name: 'Lifeline', type: 'contact' }, facts: { client_name: 'Lifeline' } });
    expect(classifyItem(owed, ctx).rung).toBe('client_waiting');
  });

  it('small money owed under 14 days is money_owed; at 14 days or more it is proactive_paid (spec 7.4)', () => {
    const fresh = item(83, 'C', { title: 'Check on the two failed autopays', created_at: '2026-12-13T15:00:00.000Z', minutes: 15, facts: { internal: true } });
    expect(classifyItem(fresh, ctx).rung).toBe('money_owed');
    const old = item(83, 'D', { title: 'Check on the two failed autopays', created_at: '2026-12-13T15:00:00.000Z', minutes: 15, facts: { internal: true, owed_since: '2026-12-01T14:00:00.000Z' } });
    expect(classifyItem(old, ctx).rung).toBe('proactive_paid');
    const tagged = item(83, 'E', { title: 'Hosting for the bakery', created_at: '2026-11-01T15:00:00.000Z', minutes: 10, tags: ['priority:money-owed'], facts: { internal: true } });
    expect(classifyItem(tagged, ctx).rung).toBe('proactive_paid');
    expect(classifyItem({ ...tagged, created_at: '2026-12-10T15:00:00.000Z' }, ctx).rung).toBe('money_owed');
    const flagged = item(83, 'F', { title: 'Card charge for the bakery', created_at: '2026-12-13T15:00:00.000Z', minutes: 10, facts: { internal: true, autopay: true } });
    expect(classifyItem(flagged, ctx).rung).toBe('money_owed');
  });

  it('money a person must chase ranks at proactive_paid from day one (scenario 5)', () => {
    const declined = item(83, 'G', { title: 'Approve the note about a declined hosting renewal', client_id: 'other', created_at: '2026-12-13T15:00:00.000Z', minutes: 5, facts: { client_name: 'A client' } });
    expect(classifyItem(declined, ctx).rung).toBe('proactive_paid');
    const unpaid = item(83, 'H', { title: 'Unpaid hosting invoice for the bakery', created_at: '2026-12-13T15:00:00.000Z', minutes: 10, facts: { internal: true } });
    expect(classifyItem(unpaid, ctx).rung).toBe('proactive_paid');
  });
});

describe('isCrisis', () => {
  it('a site-down tag is a crisis at any age', () => {
    expect(isCrisis({ title: 'Check the site', tags: ['site-down'], age_days: 40 })).toBe(true);
  });

  it('a crisis read only from the title counts while the item is fresh', () => {
    expect(isCrisis({ title: 'Checkout is throwing errors on the store', tags: [], age_days: 2 })).toBe(true);
    expect(isCrisis({ title: 'Checkout is throwing errors on the store', tags: [], age_days: 30 })).toBe(false);
  });
});

describe('isFinishStep', () => {
  it('reads launch and client approval steps, by title or tag', () => {
    expect(isFinishStep('Launch the site', [])).toBe(true);
    expect(isFinishStep('Client approval of the staged site', [])).toBe(true);
    expect(isFinishStep('Anything', ['go-live'])).toBe(true);
    expect(isFinishStep('Build the footer', [])).toBe(false);
  });
});

describe('an existing client asking for new paid work (Mike, 2026-12-15)', () => {
  it('ranks client_paid_ask, just under fresh_lead and above person_blocked, for an email task and for a thread', () => {
    const task = item(83, 'A', { title: 'Marcia Stankard: games on the site, reply ready for you', client_id: 'marcia', minutes: 10, person: { key: 'client:marcia', name: 'Marcia', type: 'lead' }, facts: { task_source: 'email', lead: true, existing_client: true, client_name: 'Marcia Stankard' } });
    const thread = item(83, 'B', { source: 'thread', title: 'Reply to Marcia: games page', minutes: 10, person: { key: 'contact:m', name: 'Marcia', type: 'lead' }, facts: { lead: true, existing_client: true } });
    const stranger = item(83, 'C', { source: 'thread', title: 'Reply to Pat: a rebuild', minutes: 10, person: { key: 'email:pat@x.com', name: 'Pat', type: 'lead' }, facts: { lead: true, from_email: 'pat@x.com' } });
    expect(classifyItem(task, ctx).rung).toBe('client_paid_ask');
    expect(classifyItem(thread, ctx).rung).toBe('client_paid_ask');
    expect(classifyItem(stranger, ctx).rung).toBe('fresh_lead');
    const order = RUNGS.map((r) => r.id);
    expect(order.indexOf('client_paid_ask')).toBe(order.indexOf('fresh_lead') + 1);
    expect(order.indexOf('person_blocked')).toBe(order.indexOf('client_paid_ask') + 1);
  });
});

describe('a pitch to us is never a lead (Mike, 2026-12-15)', () => {
  it('a pitch about a venture is a long bet; any other pitch is proactive work with no money', () => {
    const about = item(84, 'A', { source: 'thread', title: 'Reply to Josh: Referral partnership idea for Kratom News Today', minutes: 10, person: { key: 'email:j@x.com', name: 'Josh', type: 'contact' }, facts: { pitch: true, client_name: 'Kratom News Today' } });
    const other = item(84, 'B', { source: 'thread', title: 'Reply to Vee: SEO services for you', minutes: 10, person: { key: 'email:v@x.com', name: 'Vee', type: 'contact' }, facts: { pitch: true } });
    expect(classifyItem(about, ctx).rung).toBe('long_bet');
    expect(classifyItem(other, ctx).rung).toBe('proactive_free');
  });
});
