/**
 * The Quest Board's pure rules (task 95cfe4ed; spec 3.1, 3.2, 3.3, 3.6, 3.10, 3.17, 4.3, 6.2): display order, the set merge
 * (with the based_on_version rule), the carry order, source sync, the battle math, ref parsing, the card copy rules, the rule
 * emergency patterns, the picture fallback, the buttons and the act table.
 */
import { describe, it, expect, vi } from 'vitest';
import { orderItems, isOpenEmergency } from '../order';
import { planSet, type MergeExisting } from '../merge';
import { battleFor } from '../battle';
import { minutesFor, type BoardItemRow, type CardContext } from '../board';
import { DEFAULT_MINUTES } from '../types';
import { parseBoardRef, buildBoardRef, siteIdOfRef } from '../ref';
import { sizeWords, restatesCard, stripCardPrefix } from '../copy';
import { emergencyReasons, isRuleEmergencyTask } from '../rules';
import { resolvePictures } from '../picture';
import { actionsFor, type ActionInput } from '../actions';
import { carryOrder, sourceFinished } from '../day';
import { planAct } from '../service';
import { isSafeHref, setBodySchema } from '../schemas';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T0 = new Date('2026-11-29T15:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

describe('display order (spec 3.1)', () => {
  const base = { emergency_at: null, emergency_outcome: null, state_at: null };
  it('emergencies first (oldest flag first), then open by position, then Not today in the order sent, then finished oldest first; tomorrow and dropped are gone', () => {
    const items = [
      { ...base, id: 'fin2', state: 'finished', position: 0, state_at: at(20) },
      { ...base, id: 'open2', state: 'open', position: 5 },
      { ...base, id: 'later2', state: 'not_today', position: 1, state_at: at(9) },
      { ...base, id: 'em2', state: 'open', position: 0, emergency_at: at(5) },
      { ...base, id: 'tom', state: 'tomorrow', position: 2 },
      { ...base, id: 'open1', state: 'open', position: 2 },
      { ...base, id: 'fin1', state: 'finished', position: 9, state_at: at(10) },
      { ...base, id: 'em1', state: 'open', position: 7, emergency_at: at(1) },
      { ...base, id: 'later1', state: 'not_today', position: 8, state_at: at(3) },
      { ...base, id: 'drop', state: 'dropped', position: 3 },
      { ...base, id: 'cleared', state: 'open', position: 1, emergency_at: at(0), emergency_outcome: 'not_emergency' },
    ];
    const out = orderItems(items);
    expect(out.map((o) => o.item.id)).toEqual(['em1', 'em2', 'cleared', 'open1', 'open2', 'later1', 'later2', 'fin1', 'fin2']);
    expect(out.map((o) => o.slot)).toEqual(['emergency', 'emergency', 'open', 'open', 'open', 'later', 'later', 'finished', 'finished']);
  });

  it('an emergency only counts while the card is open and the flag is not cleared', () => {
    expect(isOpenEmergency({ state: 'open', emergency_at: T0, emergency_outcome: null })).toBe(true);
    expect(isOpenEmergency({ state: 'finished', emergency_at: T0, emergency_outcome: null })).toBe(false);
    expect(isOpenEmergency({ state: 'open', emergency_at: T0, emergency_outcome: 'handled' })).toBe(false);
    expect(isOpenEmergency({ state: 'open', emergency_at: null, emergency_outcome: null })).toBe(false);
  });
});

describe('the set merge (spec 3.3)', () => {
  const ex = (ref: string, over: Partial<MergeExisting> = {}): MergeExisting => ({
    id: `id-${ref}`, ref_key: ref, state: 'open', state_version: 1, added_by: 'bast', position: 0, emergency_at: null, ...over,
  });

  it('upserts by ref in the list order, adds new refs and drops open cards left out', () => {
    const plan = planSet([ex('a', { position: 0 }), ex('b', { position: 1 }), ex('c', { position: 2, state: 'not_today' })], [{ ref: 'b' }, { ref: 'n' }, { ref: 'a' }], 1);
    expect(plan.creates).toEqual([{ ref: 'n', index: 1, position: 1, flag_emergency: false }]);
    const pos = Object.fromEntries(plan.updates.map((u) => [u.ref_key, u.position]));
    expect(pos).toEqual({ b: 0, a: 2, c: 3 });
    expect(plan.dropped).toEqual(['c']);
    expect(plan.added).toEqual(['n']);
    expect(plan.updates.find((u) => u.ref_key === 'c')?.state).toBe('dropped');
    expect(plan.before).toEqual(['a', 'b', 'c']);
    expect(plan.after).toEqual(['b', 'n', 'a']);
  });

  it('a card Mike changed after Bast read the board keeps his state, in the list or not', () => {
    const plan = planSet(
      [ex('skip', { state: 'not_today', state_version: 4 }), ex('mine', { state: 'open', state_version: 5, added_by: 'mike' }), ex('old', { state: 'not_today', state_version: 2 })],
      [{ ref: 'skip' }, { ref: 'old' }],
      3,
    );
    expect(plan.updates.find((u) => u.ref_key === 'skip')?.state).toBeNull();
    expect(plan.updates.find((u) => u.ref_key === 'old')?.state).toBe('open');
    expect(plan.updates.find((u) => u.ref_key === 'mine')?.state).toBeNull();
    expect(plan.kept_by_mike.sort()).toEqual(['mine', 'skip']);
    expect(plan.reopened).toEqual(['old']);
  });

  it('with no based_on_version (a fresh check-in) the list wins, but a finished card is never reopened', () => {
    const plan = planSet([ex('a', { state: 'not_today', state_version: 9 }), ex('f', { state: 'finished', state_version: 9 }), ex('t', { state: 'tomorrow' })], [{ ref: 'a' }, { ref: 'f' }, { ref: 't' }], undefined);
    expect(plan.updates.find((u) => u.ref_key === 'a')?.state).toBe('open');
    expect(plan.updates.find((u) => u.ref_key === 'f')?.state).toBeNull();
    expect(plan.updates.find((u) => u.ref_key === 't')?.state).toBe('open');
  });

  it('never drops a rule emergency, and leaves finished, tomorrow and dropped cards alone', () => {
    const plan = planSet([ex('r', { added_by: 'rule' }), ex('f', { state: 'finished' }), ex('t', { state: 'tomorrow' }), ex('d', { state: 'dropped' })], [], 1);
    expect(plan.dropped).toEqual([]);
    expect(plan.updates.every((u) => u.state === null)).toBe(true);
  });

  it('emergency true flags a card never flagged, and false or a flagged card changes nothing', () => {
    const plan = planSet([ex('a'), ex('b', { emergency_at: T0 }), ex('c')], [{ ref: 'a', emergency: true }, { ref: 'b', emergency: true }, { ref: 'c', emergency: false }, { ref: 'n', emergency: true }], 1);
    const flag = Object.fromEntries(plan.updates.map((u) => [u.ref_key, u.flag_emergency]));
    expect(flag).toEqual({ a: true, b: false, c: false });
    expect(plan.creates[0].flag_emergency).toBe(true);
  });
});

describe('the carry order and source sync (spec 3.2, 3.1)', () => {
  it('carries former tomorrow cards first, then open by position, then not_today in the order sent there', () => {
    const items = [
      { id: '1', state: 'not_today', position: 0, state_at: at(5) },
      { id: '2', state: 'open', position: 3, state_at: null },
      { id: '3', state: 'tomorrow', position: 4, state_at: at(1) },
      { id: '4', state: 'open', position: 1, state_at: null },
      { id: '5', state: 'not_today', position: 2, state_at: at(2) },
      { id: '6', state: 'tomorrow', position: 0, state_at: at(9) },
    ];
    expect(carryOrder(items).map((i) => i.id)).toEqual(['6', '3', '4', '2', '5', '1']);
  });

  it('a card is finished at its source when its task is done, abandoned or gone, or its question answered, withdrawn or gone', () => {
    const t = (status: string | null, is_deleted = false) => ({ ref_key: `task:${U(1)}`, task_id: status ? U(1) : null, question_id: null, task: status ? { status, is_deleted } : null, question: null });
    const q = (state: string | null) => ({ ref_key: `question:${U(2)}`, task_id: null, question_id: state ? U(2) : null, task: null, question: state ? { state } : null });
    expect(sourceFinished(t('done'))).toBe(true);
    expect(sourceFinished(t('abandoned'))).toBe(true);
    expect(sourceFinished(t(null))).toBe(true);
    expect(sourceFinished(t('in_progress', true))).toBe(true);
    expect(sourceFinished(t('review'))).toBe(false);
    expect(sourceFinished(q('answered'))).toBe(true);
    expect(sourceFinished(q('withdrawn'))).toBe(true);
    expect(sourceFinished(q(null))).toBe(true);
    expect(sourceFinished(q('open'))).toBe(false);
    expect(sourceFinished({ ref_key: `note:${U(3)}`, task_id: null, question_id: null, task: null, question: null })).toBe(false);
  });
});

describe('the battle math (spec 4.3)', () => {
  it('the goal is every card on today\'s board, open and finished, whatever the free time', () => {
    const items = [{ state: 'finished', minutes: 30 }, { state: 'finished', minutes: 15 }, { state: 'open', minutes: 60 }, { state: 'not_today', minutes: 10 }];
    expect(battleFor(items, 300)).toEqual({ free_minutes: 300, goal_minutes: 115, done_minutes: 45, open_minutes: 70, won: false });
    expect(battleFor(items, 60).goal_minutes).toBe(115);
    expect(battleFor(items, 0)).toEqual({ free_minutes: 0, goal_minutes: 115, done_minutes: 45, open_minutes: 70, won: false });
    expect(battleFor(items, null).goal_minutes).toBe(115);
  });

  it('a card dropped or moved to tomorrow takes its minutes out of the goal', () => {
    const base = [{ state: 'finished', minutes: 20 }, { state: 'open', minutes: 40 }, { state: 'open', minutes: 25 }];
    expect(battleFor(base, 300).goal_minutes).toBe(85);
    expect(battleFor([base[0], base[1], { state: 'tomorrow', minutes: 25 }], 300).goal_minutes).toBe(60);
    expect(battleFor([base[0], { state: 'dropped', minutes: 40 }, base[2]], 300).goal_minutes).toBe(45);
  });

  it('is won only when every card on the board is finished', () => {
    expect(battleFor([{ state: 'finished', minutes: 20 }, { state: 'open', minutes: 5 }], 300).won).toBe(false);
    expect(battleFor([{ state: 'finished', minutes: 20 }, { state: 'not_today', minutes: 5 }], 300).won).toBe(false);
    expect(battleFor([{ state: 'finished', minutes: 20 }, { state: 'finished', minutes: 5 }, { state: 'tomorrow', minutes: 30 }], 300)).toEqual(
      { free_minutes: 300, goal_minutes: 25, done_minutes: 25, open_minutes: 0, won: true },
    );
    expect(battleFor([{ state: 'finished', minutes: 20 }, { state: 'dropped', minutes: 30 }], 300).won).toBe(true);
  });

  it('a card with no estimate still counts toward the goal at the board\'s default size', () => {
    const ctx = (estimated: number | null) => ({ client: null, project: null, site: null, task: { estimated_minutes: estimated } }) as unknown as CardContext;
    const row = (ref: string, size: number | null = null) => ({ ref_key: ref, size_minutes: size }) as unknown as BoardItemRow;
    const none = new Map<string, number>();
    const unsized = minutesFor(row(`task:${U(1)}`), ctx(null), none);
    const note = minutesFor(row(`note:${U(2)}`), { client: null, project: null, site: null, task: null }, none);
    const estimated = minutesFor(row(`task:${U(3)}`), ctx(45), none);
    expect(unsized).toBe(DEFAULT_MINUTES);
    expect(note).toBe(DEFAULT_MINUTES);
    expect(estimated).toBe(45);
    expect(minutesFor(row(`task:${U(4)}`, 20), ctx(45), none)).toBe(20);
    const b = battleFor([{ state: 'open', minutes: unsized }, { state: 'finished', minutes: note }, { state: 'open', minutes: estimated }], 300);
    expect(b.goal_minutes).toBe(DEFAULT_MINUTES * 2 + 45);
    expect(b.done_minutes).toBe(DEFAULT_MINUTES);
  });

  it('an empty board has no goal and no win', () => {
    expect(battleFor([], 300)).toEqual({ free_minutes: 300, goal_minutes: 0, done_minutes: 0, open_minutes: 0, won: false });
    expect(battleFor([{ state: 'tomorrow', minutes: 30 }], null)).toEqual({ free_minutes: null, goal_minutes: 0, done_minutes: 0, open_minutes: 0, won: false });
  });
});

describe('refs (spec 2.5)', () => {
  it('parses the board\'s own kinds and delegates home keys', () => {
    expect(parseBoardRef(`task:${U(1)}`)).toEqual({ kind: 'task', id: U(1) });
    expect(parseBoardRef(`question:${U(2)}`)).toEqual({ kind: 'question', id: U(2) });
    expect(parseBoardRef(`note:${U(3)}`)).toEqual({ kind: 'note', id: U(3) });
    expect(parseBoardRef('thread:mike@x.com:18c2')).toEqual({ kind: 'home', item: { kind: 'thread', account: 'mike@x.com', thread_id: '18c2' } });
    expect(parseBoardRef(`site:${U(4)}`)?.kind).toBe('home');
  });

  it('refuses keys that are not canonical', () => {
    for (const bad of ['task:3F0C3C55-6A39-4C5D-9A77-0D4F6F7B3F11', 'question:nope', `note:${U(3)} `, 'task:', 'bogus:1', '', 'x'.repeat(301), 42, null]) {
      expect(parseBoardRef(bad), String(bad)).toBeNull();
    }
  });

  it('builds canonical keys and reads a site key\'s site', () => {
    expect(buildBoardRef({ kind: 'task', id: '3F0C3C55-6A39-4C5D-9A77-0D4F6F7B3F11' })).toBe('task:3f0c3c55-6a39-4c5d-9a77-0d4f6f7b3f11');
    expect(siteIdOfRef(parseBoardRef(`site:${U(4)}`)!)).toBe(U(4));
    expect(siteIdOfRef(parseBoardRef(`task:${U(4)}`)!)).toBeNull();
  });
});

describe('card copy (spec 3.1, 6.2)', () => {
  it('size words', () => {
    expect([1, 7, 8, 19, 20, 44, 45, 89, 90, 120, 150, 480].map(sizeWords)).toEqual([
      'A few minutes', 'A few minutes', 'About 15 minutes', 'About 15 minutes', 'About half an hour', 'About half an hour',
      'About an hour', 'About an hour', 'About 1.5 hours', 'About 2 hours', 'About 2.5 hours', 'About 8 hours',
    ]);
  });

  it('restatesCard finds the client, project or site the card shows, as a whole word', () => {
    const card = { client: { name: 'Thermalnetics' }, project: { name: 'Spring launch' }, site: { name: 'AB' } };
    expect(restatesCard('This is work on Thermalnetics', card)).toBe(true);
    expect(restatesCard('the spring launch waits on it', card)).toBe(true);
    expect(restatesCard('Kue asked Tuesday; launch waits on it', card)).toBe(false);
    expect(restatesCard('ThermalneticsX is not a match', card)).toBe(false);
    expect(restatesCard('AB is too short to count', card)).toBe(false);
    expect(restatesCard(null, card)).toBe(false);
  });

  it('a title loses a leading client, project or site name, but never all of itself', () => {
    const card = { client: { name: 'Thermalnetics' }, project: null, site: { name: 'thermalnetics.com' } };
    expect(stripCardPrefix('Thermalnetics: homepage review', card)).toBe('homepage review');
    expect(stripCardPrefix('thermalnetics.com - fix the form', card)).toBe('fix the form');
    expect(stripCardPrefix('Thermalnetics', card)).toBe('Thermalnetics');
    expect(stripCardPrefix('Review Thermalnetics copy', card)).toBe('Review Thermalnetics copy');
  });
});

describe('rule emergency patterns (spec 3.2; parity with checkin.py and its tests)', () => {
  const down = (title: string) => emergencyReasons({ title, tags: [] }).includes('site_down');
  it('site down only for an outage (the check-in\'s own cases)', () => {
    for (const title of ['graceoc.com: wipe the old site down to the rebrand message', 'Back up the site, send the files, take it offline',
      'Strip the server down to the essentials', 'The backlog is down to three items', 'Site downloads page copy']) {
      expect(down(title), title).toBe(false);
    }
    for (const title of ['Vermont Urns down alert, check site', 'Acme site down', 'Acme: site down, check DNS', 'Site down for two hours',
      'Lifeline site is down', 'The server went down overnight', 'Website offline again', 'Shop not loading',
      'Host outage on the Pages project', 'Portal unreachable from the office', 'Acme site\'s down']) {
      expect(down(title), title).toBe(true);
    }
  });

  it('security by word or tag', () => {
    const sec = (title: string, tags: string[] = []) => emergencyReasons({ title, tags }).includes('security');
    for (const t of ['Rotate the Slack bot token (exposed in a transcript)', 'Malware found on the shop', 'Site hacked', 'Data breach notice', 'Patch the vulnerability', 'Phishing mail from the bank', 'Credentials leaked']) {
      expect(sec(t), t).toBe(true);
    }
    expect(sec('Rotate the tires')).toBe(false);
    expect(sec('Plain chore')).toBe(false);
    for (const tag of ['security', 'security-flag', 'inquisitor', 'compromise']) expect(sec('Plain chore', [tag]), tag).toBe(true);
    for (const tag of ['site-down', 'outage', 'uptime', 'down']) expect(isRuleEmergencyTask({ title: 'Plain chore', tags: [tag] }), tag).toBe(true);
    expect(isRuleEmergencyTask({ title: 'Plain chore', tags: ['bast-doable'] })).toBe(false);
  });
});

describe('pictures (spec 3.10)', () => {
  const imageDb = (over: { clients?: unknown[]; sites?: unknown[]; projects?: unknown[] } = {}) => ({
    client: { findMany: vi.fn().mockResolvedValue(over.clients ?? []) },
    site: { findMany: vi.fn().mockResolvedValue(over.sites ?? []) },
    project: { findMany: vi.fn().mockResolvedValue(over.projects ?? []) },
  });
  const client = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, is_deleted: false, logo_url: null, logo_dark_url: null, icon: null, ...extra });
  const site = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, is_deleted: false, client_id: null, logo_url: null, logo_dark_url: null, thumbnail_url: null, ...extra });

  it('uses the logos lookup in Mike\'s order: site logo, client logo, site thumbnail, then an icon on the client tint', async () => {
    const db = imageDb({
      clients: [client(U(1), 'Acme', { logo_url: 'https://cdn.example/acme.png', logo_dark_url: 'https://cdn.example/acme-dark.png' }), client(U(3), 'Thermalnetics', { icon: 'Flame' })],
      sites: [site(U(2), 'acme.com', { client_id: U(1), logo_url: 'https://cdn.example/site.png' }), site(U(4), 'thermal.com', { thumbnail_url: 'https://cdn.example/thumb.png' })],
    });
    const pics = await resolvePictures(db as never, [
      { site_id: U(2), client_id: U(1), project_id: null },
      { site_id: null, client_id: U(1), project_id: null },
      { site_id: U(4), client_id: U(3), project_id: null },
      { site_id: null, client_id: U(3), project_id: null },
    ]);
    expect(pics.map((p) => p.kind)).toEqual(['site_logo', 'client_logo', 'site_thumbnail', 'icon']);
    expect(pics[0]).toMatchObject({ url: 'https://cdn.example/site.png', alt: 'acme.com logo' });
    expect(pics[1]).toMatchObject({ url: 'https://cdn.example/acme.png', url_dark: 'https://cdn.example/acme-dark.png', alt: 'Acme logo' });
    expect(pics[3]).toMatchObject({ icon: 'Flame', url: null, alt: 'Thermalnetics icon' });
    expect(pics[3].tint).toBe(pics[2].tint);
  });

  it('falls through to the building, Globe for a site-only card, and no label for a card with nothing behind it', async () => {
    const db = imageDb({ clients: [client(U(1), 'Acme')], sites: [site(U(2), 'acme.com')] });
    const pics = await resolvePictures(db as never, [
      { site_id: null, client_id: U(1), project_id: null },
      { site_id: U(2), client_id: null, project_id: null },
      { site_id: null, client_id: null, project_id: null },
    ]);
    expect(pics.map((p) => [p.kind, p.icon, p.alt])).toEqual([['icon', 'Building2', 'Acme icon'], ['icon', 'Globe', 'acme.com icon'], ['icon', 'Building2', '']]);
  });

  it('reads in one batched query per kind, never one per card, and nothing for an empty board', async () => {
    const db = imageDb({ clients: [client(U(1), 'Acme')], sites: [site(U(2), 'acme.com', { client_id: U(1) })] });
    await resolvePictures(db as never, [
      { site_id: U(2), client_id: U(1), project_id: null },
      { site_id: null, client_id: U(1), project_id: null },
      { site_id: U(2), client_id: null, project_id: null },
    ]);
    expect(db.client.findMany).toHaveBeenCalledTimes(1);
    expect(db.site.findMany).toHaveBeenCalledTimes(1);
    const none = imageDb();
    expect(await resolvePictures(none as never, [])).toEqual([]);
    expect(none.client.findMany).not.toHaveBeenCalled();
  });
});

describe('buttons (spec 3.17)', () => {
  const base: ActionInput = {
    state: 'open', emergency: false, ask_kind: 'do', ref_kind: 'task', task_status: 'not_started', question: null, send: null,
    links: [{ label: 'Open the card', href: '/tasks/x' }], finished_by: null, finished_at: null, now: T0,
  };
  const ids = (i: Partial<ActionInput>) => actionsFor({ ...base, ...i }).map((a) => a.id);

  it('do and read: done, open, talk, then Not today and Tomorrow', () => {
    expect(ids({})).toEqual(['done', 'open', 'talk', 'not_today', 'tomorrow']);
    expect(ids({ ask_kind: 'read', links: [] })).toEqual(['done', 'talk', 'not_today', 'tomorrow']);
    expect(actionsFor(base)[1].href).toBe('/tasks/x');
  });

  it('an open emergency leads with Handled and Not an emergency', () => {
    expect(ids({ emergency: true }).slice(0, 2)).toEqual(['handled', 'not_emergency']);
  });

  it('decide with options gives one answer per option; answer without options asks for words', () => {
    const decide = actionsFor({ ...base, ask_kind: 'decide', ref_kind: 'question', question: { state: 'open', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }] } });
    expect(decide.slice(0, 3)).toEqual([{ id: 'answer', label: 'Yes', option_id: 'a' }, { id: 'answer', label: 'No', option_id: 'b' }, { id: 'talk', label: 'Talk it through' }]);
    expect(ids({ ask_kind: 'answer', ref_kind: 'question', question: { state: 'open', options: [] } }).slice(0, 2)).toEqual(['answer', 'talk']);
    expect(actionsFor({ ...base, ask_kind: 'answer', ref_kind: 'question', question: { state: 'open', options: [] } })[0].needs_text).toBe(true);
  });

  it('review: accept, reject with words, talk', () => {
    const a = actionsFor({ ...base, ask_kind: 'review' });
    expect(a.map((x) => x.id).slice(0, 3)).toEqual(['accept', 'reject', 'talk']);
    expect(a[1].needs_text).toBe(true);
  });

  it('send with a draft: send, the short one when there is one, open, talk; without: open, done, talk', () => {
    expect(ids({ ask_kind: 'send', ref_kind: 'home', send: { item_key: 'thread:a:b', draft_id: 'd1', short_draft_id: 's1' } }).slice(0, 4)).toEqual(['send', 'send_short', 'open', 'talk']);
    expect(ids({ ask_kind: 'send', ref_kind: 'home', send: { item_key: 'thread:a:b', draft_id: 'd1', short_draft_id: null } }).slice(0, 3)).toEqual(['send', 'open', 'talk']);
    expect(ids({ ask_kind: 'send' }).slice(0, 3)).toEqual(['open', 'done', 'talk']);
  });

  it('a Triage card: open and talk', () => {
    expect(ids({ task_status: 'triage' })).toEqual(['open', 'talk', 'not_today', 'tomorrow']);
  });

  it('a Not today card loses Not today; a finished card offers Undo only for ten minutes after Mike\'s own finish', () => {
    expect(ids({ state: 'not_today' })).toEqual(['done', 'open', 'talk', 'tomorrow']);
    expect(ids({ state: 'finished', finished_by: 'mike', finished_at: at(-5) })).toEqual(['reopen']);
    expect(ids({ state: 'finished', finished_by: 'mike', finished_at: at(-11) })).toEqual([]);
    expect(ids({ state: 'finished', finished_by: 'source', finished_at: at(-1) })).toEqual([]);
  });
});

describe('the act table (spec 3.6)', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    state: 'open', state_by: 'bast', state_at: null, emergency_at: null, emergency_outcome: null, not_today_count: 0, added_by: 'bast', ...over,
  }) as Parameters<typeof planAct>[0];
  const act = (it: Parameters<typeof planAct>[0], action: string, extra: Record<string, unknown> = {}, actor: 'mike' | 'bast' = 'mike') =>
    planAct(it, { action, ...extra } as never, actor, T0);

  it('finish from open or not_today stores the outcome and the pool ids', () => {
    const r = act(item({ state: 'not_today' }), 'finish', { outcome: 'answered', finisher_id: U(9), celebration_id: U(8) });
    expect(r.state).toBe('finished');
    expect(r.data).toMatchObject({ state: 'finished', outcome: 'answered', finisher_id: U(9), celebration_id: U(8), state_by: 'mike' });
    expect(act(item(), 'finish').data).toMatchObject({ outcome: 'done' });
  });

  it('finish and Handled still land on a card its source finished a moment before Mike\'s tap, never on one Mike already finished', () => {
    const src = item({ state: 'finished', state_by: 'source', state_at: at(-1) });
    expect(act(src, 'finish', { outcome: 'accepted', finisher_id: U(9) })).toMatchObject({ state: 'finished', fromSource: true, data: { outcome: 'accepted', finisher_id: U(9), state_by: 'mike' } });
    expect(act(item({ state: 'finished', state_by: 'source', emergency_at: at(-5) }), 'handled')).toMatchObject({ fromSource: true, data: { outcome: 'handled', emergency_outcome: 'handled' } });
    expect(act(item(), 'finish').fromSource).toBe(false);
    expect(() => act(item({ state: 'finished', state_by: 'mike', state_at: at(-1) }), 'finish')).toThrow(expect.objectContaining({ code: 'not_open' }));
    expect(() => act(src, 'handled')).toThrow(expect.objectContaining({ code: 'not_open' }));
  });

  it('every action refuses a state it does not allow with 409 not_open', () => {
    const cases: [string, string][] = [['finish', 'finished'], ['finish', 'dropped'], ['not_today', 'not_today'], ['tomorrow', 'finished'], ['drop', 'tomorrow'], ['handled', 'open'], ['not_emergency', 'open'], ['flag_emergency', 'finished'], ['talk', 'dropped']];
    for (const [a, s] of cases) expect(() => act(item({ state: s }), a), `${a} from ${s}`).toThrow(expect.objectContaining({ statusCode: 409, code: 'not_open' }));
  });

  it('reopen only a card Mike finished within ten minutes (409 cannot_reopen otherwise)', () => {
    expect(act(item({ state: 'finished', state_by: 'mike', state_at: at(-9) }), 'reopen').data).toMatchObject({ state: 'open', outcome: null, finisher_id: null });
    for (const it of [item({ state: 'finished', state_by: 'mike', state_at: at(-11) }), item({ state: 'finished', state_by: 'source', state_at: at(-1) }), item({ state: 'open' })]) {
      expect(() => act(it, 'reopen')).toThrow(expect.objectContaining({ statusCode: 409, code: 'cannot_reopen' }));
    }
  });

  it('Not today counts up; Tomorrow and drop take the card off', () => {
    expect(act(item({ not_today_count: 2 }), 'not_today').data).toMatchObject({ state: 'not_today', not_today_count: 3 });
    expect(act(item({ state: 'not_today' }), 'tomorrow').state).toBe('tomorrow');
    expect(act(item({ state: 'not_today' }), 'drop', {}, 'bast').data).toMatchObject({ state: 'dropped', state_by: 'bast' });
  });

  it('Handled finishes an emergency; Not an emergency keeps it open, and a rule card goes to the end', () => {
    const em = item({ emergency_at: at(-3) });
    expect(act(em, 'handled').data).toMatchObject({ state: 'finished', outcome: 'handled', emergency_outcome: 'handled', finisher_id: null });
    expect(act(em, 'handled', { finisher_id: U(9), celebration_id: U(8) }).data).toMatchObject({ outcome: 'handled', finisher_id: U(9), celebration_id: U(8) });
    const ne = act(em, 'not_emergency');
    expect(ne).toMatchObject({ state: 'open', stateChanged: false, toEnd: false, data: { emergency_outcome: 'not_emergency' } });
    expect(act(item({ emergency_at: at(-3), added_by: 'rule' }), 'not_emergency').toEnd).toBe(true);
  });

  it('flag_emergency stamps the caller, brings a Not today card back to open, and is a no-op on an open emergency', () => {
    expect(act(item(), 'flag_emergency', {}, 'bast')).toMatchObject({ state: 'open', stateChanged: false, data: { emergency_at: T0, emergency_by: 'bast' } });
    expect(act(item({ state: 'not_today' }), 'flag_emergency')).toMatchObject({ state: 'open', stateChanged: true });
    expect(act(item({ emergency_at: at(-1) }), 'flag_emergency').noop).toBe(true);
  });

  it('talk records the request; talked clears it from any state', () => {
    expect(act(item(), 'talk').data).toEqual({ talk_at: T0 });
    expect(act(item({ state: 'finished' }), 'talked').data).toEqual({ talk_at: null });
  });
});

describe('request checks (spec 4.7, 3.3)', () => {
  it('a link is https or an in-app path, never another scheme', () => {
    for (const ok of ['https://acme.com/x', '/tasks/1', '/projects/2?tab=plan']) expect(isSafeHref(ok), ok).toBe(true);
    for (const bad of ['http://acme.com', 'javascript:alert(1)', '//evil.com', '/\\evil.com', 'data:text/html,x', 'https://', 'mailto:a@b.c', '/a b']) expect(isSafeHref(bad), bad).toBe(false);
  });

  it('a set refuses the same ref twice and an unknown field', () => {
    expect(setBodySchema.safeParse({ items: [{ ref: 'note:1' }, { ref: 'note:1' }] }).success).toBe(false);
    expect(setBodySchema.safeParse({ items: [{ ref: 'note:1', colour: 'red' }] }).success).toBe(false);
    expect(setBodySchema.safeParse({ items: [{ ref: 'note:1', links: [{ label: 'x', href: 'javascript:1' }] }] }).success).toBe(false);
    expect(setBodySchema.safeParse({ based_on_version: 3, items: [{ ref: 'note:1', size_minutes: 20, ask_kind: 'decide' }] }).success).toBe(true);
  });
});
