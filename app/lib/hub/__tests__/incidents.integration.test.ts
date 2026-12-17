/**
 * Incidents against a scratch Postgres (dashboard version C step 3, task 8ba05a6f; spec 3.2, 9.1, 10 "step 3"): one outage with
 * three signals is one incident and one card; the system updates it in place; outage tasks hang inside it and a known single
 * step fix does not; the timeline carries client emails both ways and the drafted note in order; closing it closes its tasks with
 * no-client-note and keeps the whole record; a site that answers again closes its incident. Skips unless DATABASE_URL names the
 * scratch database. It removes everything it seeds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH } from '@/lib/engine/__tests__/seed';
import type { AuthPayload } from '@/lib/auth/middleware';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { applyWatch, watchBodySchema } from '@/lib/home/emergency/store';
import { addEvents, closeIncident, getIncident, joinThread, listFeed, NO_CLIENT_NOTE_TAG } from '../incidents';
import { loadContainer, loadHub } from '../load';
import { CLOSED_WITH_INCIDENT_COMMENT } from '../copy';

const MIN = 60_000;
const tag = `inc-${randomUUID().slice(0, 8)}`;
const HOST = `${tag}.example.test`;
const HOST2 = `${tag}-two.example.test`;
const ACCOUNT = `${tag}@example.test`;

let clientId = '';
let siteId = '';
let site2Id = '';
let outageTask = '';
let fixTask = '';
let otherTask = '';
let askId = '';
let incidentId = '';
const started = new Date(Date.now() - 30 * MIN);

const mike = (): AuthPayload => ({ userId: MIKE_USER_ID, email: 'mike@example.test', role: 'admin', via: 'session' }) as AuthPayload;
const kuma = (domain: string, startedAt: Date) => ({ monitor: `m-${domain}`, domain, client_id: clientId, started: startedAt.toISOString(), escalated: true });
const report = (b: unknown, at = new Date()) => applyWatch(prisma, MIKE_USER_ID, watchBodySchema.parse(b), at);

async function cleanup() {
  const sites = [siteId, site2Id].filter(Boolean);
  if (sites.length) {
    const incs = await prisma.incident.findMany({ where: { site_id: { in: sites } }, select: { id: true } });
    await prisma.hubItemState.deleteMany({ where: { key: { in: incs.map((i) => `c:incident:${i.id}`) } } });
    await prisma.task.updateMany({ where: { site_id: { in: sites } }, data: { incident_id: null } });
    await prisma.incident.deleteMany({ where: { site_id: { in: sites } } });
    await prisma.homeSiteIncident.deleteMany({ where: { site_id: { in: sites } } });
    await prisma.homeAction.deleteMany({ where: { user_id: MIKE_USER_ID, item_key: { in: sites.map((s) => `site:${s}`) } } });
    const tasks = await prisma.task.findMany({ where: { site_id: { in: sites } }, select: { id: true } });
    await prisma.comment.deleteMany({ where: { task_id: { in: tasks.map((t) => t.id) } } });
    await prisma.task.deleteMany({ where: { id: { in: tasks.map((t) => t.id) } } });
  }
  if (askId) await prisma.emailAsk.deleteMany({ where: { account: ACCOUNT } });
  if (sites.length) await prisma.site.deleteMany({ where: { id: { in: sites } } });
  if (clientId) await prisma.client.deleteMany({ where: { id: clientId } });
}

describe.skipIf(!SCRATCH)('incidents (real database)', () => {
  beforeAll(async () => {
    const client = await prisma.client.create({ data: { name: `Incident ${tag} Bakery`, type: 'direct', status: 'active' } });
    clientId = client.id;
    siteId = (await prisma.site.create({ data: { name: 'Bakery', url: `https://${HOST}/`, client_id: clientId } })).id;
    site2Id = (await prisma.site.create({ data: { name: 'Bakery two', url: `https://${HOST2}/`, client_id: clientId } })).id;
    askId = (
      await prisma.emailAsk.create({
        data: {
          message_id: `${tag}-m1`, thread_id: `${tag}-t1`, account: ACCOUNT, from_name: 'Uptime', from_email: `alerts@${tag}-wpmu.example`,
          subject: `Down alert: ${HOST}`, queue: 'do', severity: 'internal', is_urgent: true, state: 'open',
          deep_link: `https://mail.example.test/${tag}/1`, received_at: new Date(Date.now() - 20 * MIN),
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanup();
  });

  it('three signals for one outage make one incident, updated in place', async () => {
    // Signal 1: the watchdog reports it down.
    await report({ kuma: [kuma(HOST, started)], checks: [] }, new Date(started.getTime() + 12 * MIN));
    // Signal 2: the watchdog still lists it.
    await report({ kuma: [kuma(HOST, started)], checks: [] }, new Date(started.getTime() + 17 * MIN));
    // Signal 3: an alert mail names it and Bast's own check finds it down.
    await report({ kuma: [kuma(HOST, started)], checks: [{ key: `site:${siteId}`, up: false, summary: 'HTTP 503 from the origin', checked_at: new Date(started.getTime() + 20 * MIN).toISOString() }] }, new Date(started.getTime() + 21 * MIN));

    const incs = await prisma.incident.findMany({ where: { site_id: siteId } });
    expect(incs).toHaveLength(1);
    incidentId = incs[0].id;
    expect(incs[0]).toMatchObject({ state: 'open', title: `${HOST} is down`, created_by: 'watchdog', client_id: clientId, summary: 'HTTP 503 from the origin', last_check_up: false });
    const signals = await prisma.homeSiteIncident.findMany({ where: { site_id: siteId } });
    expect(signals).toHaveLength(2);
    expect(signals.every((s) => s.incident_id === incidentId)).toBe(true);
    const events = await prisma.incidentEvent.findMany({ where: { incident_id: incidentId }, orderBy: { at: 'asc' } });
    expect(events.map((e) => e.kind)).toEqual(['opened', 'check']);
  });

  it('an outage task for the site hangs inside it; a known single step fix and an older task do not', async () => {
    outageTask = (await prisma.task.create({ data: { title: `${HOST} is down`, site_id: siteId, client_id: clientId, assignee_id: MIKE_USER_ID, status: 'not_started', tags: ['site-down'] } })).id;
    fixTask = (await prisma.task.create({ data: { title: `Site down: SSL certificate expired on ${HOST}`, site_id: siteId, client_id: clientId, status: 'not_started', tags: ['site-down'] } })).id;
    otherTask = (await prisma.task.create({ data: { title: `${HOST} went offline`, site_id: siteId, client_id: clientId, status: 'not_started', tags: [], created_at: new Date(started.getTime() - 60 * MIN) } })).id;
    await report({ kuma: [kuma(HOST, started)], checks: [] });
    const tasks = await prisma.task.findMany({ where: { id: { in: [outageTask, fixTask, otherTask] } }, select: { id: true, incident_id: true } });
    expect(tasks.find((t) => t.id === outageTask)!.incident_id).toBe(incidentId);
    expect(tasks.find((t) => t.id === fixTask)!.incident_id).toBeNull();
    expect(tasks.find((t) => t.id === otherTask)!.incident_id).toBeNull();
    expect(await prisma.incidentEvent.count({ where: { incident_id: incidentId, kind: 'task', ref: outageTask } })).toBe(1);
  });

  it('the timeline shows what was tried and the client emails both ways, in order, with the note as a draft for Mike', async () => {
    const t = (m: number) => new Date(started.getTime() + m * MIN);
    await joinThread(prisma, incidentId, `thread:${ACCOUNT}:${tag}-client`);
    await addEvents(prisma, incidentId, [
      { kind: 'email_in', at: t(22), text: 'Jill says the shop will not load', by: 'Jill', ref: `<${tag}-in@mail>`, thread_key: `thread:${ACCOUNT}:${tag}-client` },
      { kind: 'tried', at: t(24), text: 'Restarted PHP on the host', by: 'bast', ref: `${tag}-try-1` },
      { kind: 'draft_note', at: t(25), text: 'A note to the client is drafted in your inbox', by: 'bast', ref: `${tag}-draft`, url: 'https://mail.google.com/mail/u/0/#drafts' },
      { kind: 'email_out', at: t(26), text: 'We are on it', by: 'Mike', ref: `<${tag}-out@mail>`, thread_key: `thread:${ACCOUNT}:${tag}-client` },
    ]);
    // A repeat of the same message is not a second line.
    expect(await addEvents(prisma, incidentId, [{ kind: 'email_in', at: t(22), text: 'Jill says the shop will not load', by: 'Jill', ref: `<${tag}-in@mail>` }])).toBe(0);

    const rec = await getIncident(prisma, incidentId);
    expect(rec.incident.thread_keys).toEqual([`thread:${ACCOUNT}:${tag}-client`]);
    const kinds = rec.events.map((e) => e.kind);
    expect(kinds.indexOf('email_in')).toBeLessThan(kinds.indexOf('tried'));
    expect(kinds.indexOf('tried')).toBeLessThan(kinds.indexOf('draft_note'));
    expect(kinds.indexOf('draft_note')).toBeLessThan(kinds.indexOf('email_out'));
    const feed = await listFeed(prisma);
    expect(feed.incidents.find((i) => i.id === incidentId)).toMatchObject({ drafted: true, domain: HOST, client_name: `Incident ${tag} Bakery` });
    expect(JSON.stringify(rec.events)).not.toMatch(/@example\.test(?![:])|alerts@/);
  });

  it('the hub shows one card for the outage, with the timeline on its screen', async () => {
    const hub = await loadHub(prisma, MIKE_USER_ID, new Date());
    const mine = hub.containers.filter((c) => c.kind === 'incident' && (c.key === `c:incident:${incidentId}` || c.key === `c:incident:site:${siteId}`));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ key: `c:incident:${incidentId}`, group: 'now', status: { word: 'Down' } });
    expect(mine[0].item_refs).toContain(`task:${outageTask}`);
    expect(mine[0].item_refs).not.toContain(`task:${fixTask}`);

    const screen = await loadContainer(prisma, MIKE_USER_ID, `c:incident:${incidentId}`, new Date());
    expect(screen.incident).toMatchObject({ id: incidentId, state: 'open', domain: HOST });
    const timeline = screen.incident!.timeline!;
    expect(timeline.find((e) => e.kind === 'draft_note')).toMatchObject({ draft: true });
    expect(timeline.filter((e) => e.kind === 'email_in' || e.kind === 'email_out')).toHaveLength(2);
    expect(screen.items.map((i) => i.ref)).toContain(`task:${outageTask}`);
  });

  it('closing the incident closes its tasks with no-client-note and keeps the whole record', async () => {
    const before = await prisma.incidentEvent.count({ where: { incident_id: incidentId } });
    const res = await closeIncident(prisma, incidentId, { reason: 'fixed', by: 'mike', actor: mike() });
    expect(res).toMatchObject({ closed: true, tasks_closed: [outageTask], tasks_left: [] });
    const t = await prisma.task.findUnique({ where: { id: outageTask }, select: { status: true, tags: true } });
    expect(t!.status).toBe('done');
    expect(t!.tags).toContain(NO_CLIENT_NOTE_TAG);
    expect(await prisma.comment.count({ where: { task_id: outageTask, content: CLOSED_WITH_INCIDENT_COMMENT, is_internal: true } })).toBe(1);
    expect((await prisma.task.findUnique({ where: { id: fixTask }, select: { status: true } }))!.status).toBe('not_started');
    const signals = await prisma.homeSiteIncident.findMany({ where: { incident_id: incidentId } });
    expect(signals.every((s) => s.closed_at && s.close_reason === 'incident_closed')).toBe(true);

    const rec = await getIncident(prisma, incidentId);
    expect(rec.incident).toMatchObject({ state: 'closed', close_reason: 'fixed' });
    expect(rec.events.length).toBe(before + 1);
    expect(rec.events.at(-1)!.kind).toBe('closed');

    // Closing again changes nothing.
    expect(await closeIncident(prisma, incidentId, { reason: 'fixed', by: 'mike', actor: mike() })).toMatchObject({ closed: false });

    // The hub drops the card; its screen still opens with the record.
    const hub = await loadHub(prisma, MIKE_USER_ID, new Date());
    expect(hub.containers.some((c) => c.key === `c:incident:${incidentId}`)).toBe(false);
    const screen = await loadContainer(prisma, MIKE_USER_ID, `c:incident:${incidentId}`, new Date());
    expect(screen.incident).toMatchObject({ state: 'closed' });
    expect(screen.container.status.word).toBe('Closed');
    expect(screen.incident!.timeline!.length).toBe(before + 1);
  });

  it('a site that answers again closes its incident and the tasks inside it', async () => {
    const s2 = new Date(Date.now() - 25 * MIN);
    await report({ kuma: [kuma(HOST2, s2)], checks: [] });
    const inc = await prisma.incident.findFirstOrThrow({ where: { site_id: site2Id, state: 'open' } });
    const t2 = (await prisma.task.create({ data: { title: `${HOST2} is down`, site_id: site2Id, client_id: clientId, status: 'not_started', tags: ['site-down'] } })).id;
    await report({ kuma: [kuma(HOST2, s2)], checks: [] });
    expect((await prisma.task.findUnique({ where: { id: t2 } }))!.incident_id).toBe(inc.id);

    // The watchdog no longer lists it.
    await report({ kuma: [], checks: [] });
    const after = await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } });
    expect(after).toMatchObject({ state: 'closed', close_reason: 'watchdog_closed' });
    const kinds = (await prisma.incidentEvent.findMany({ where: { incident_id: inc.id }, orderBy: [{ at: 'asc' }, { created_at: 'asc' }] })).map((e) => e.kind);
    expect(kinds.slice(-2)).toEqual(['result', 'closed']);
    const t = await prisma.task.findUniqueOrThrow({ where: { id: t2 }, select: { status: true, tags: true } });
    expect(t.status).toBe('done');
    expect(t.tags).toContain(NO_CLIENT_NOTE_TAG);

    // A new outage on the same site later is a new incident.
    await report({ kuma: [kuma(HOST2, new Date())], checks: [] });
    expect(await prisma.incident.count({ where: { site_id: site2Id } })).toBe(2);
    expect(await prisma.incident.count({ where: { site_id: site2Id, state: 'open' } })).toBe(1);
  });

  it('an outage task made after the last down report is linked and closed when the very next report says the site answers', async () => {
    const inc = await prisma.incident.findFirstOrThrow({ where: { site_id: site2Id, state: 'open' } });
    const late = (await prisma.task.create({ data: { title: `${HOST2} is down again`, site_id: site2Id, client_id: clientId, status: 'not_started', tags: ['site-down'] } })).id;
    const fix = (await prisma.task.create({ data: { title: `Site down: domain expired for ${HOST2}`, site_id: site2Id, client_id: clientId, status: 'not_started', tags: ['site-down'] } })).id;
    // No report and no hub load in between: the next report is the recovery.
    await report({ kuma: [], checks: [] });
    expect(await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } })).toMatchObject({ state: 'closed', close_reason: 'watchdog_closed' });
    const t = await prisma.task.findUniqueOrThrow({ where: { id: late }, select: { status: true, incident_id: true, tags: true } });
    expect(t).toMatchObject({ status: 'done', incident_id: inc.id });
    expect(t.tags).toContain(NO_CLIENT_NOTE_TAG);
    // The known single step fix stays its own open task.
    expect(await prisma.task.findUniqueOrThrow({ where: { id: fix }, select: { status: true, incident_id: true } })).toMatchObject({ status: 'not_started', incident_id: null });
  });

  it('two signals at the same moment still make one incident (the site lock)', async () => {
    await prisma.incident.updateMany({ where: { site_id: site2Id, state: 'open' }, data: { state: 'closed', closed_at: new Date(), close_reason: 'fixed' } });
    await prisma.homeSiteIncident.updateMany({ where: { site_id: site2Id, closed_at: null }, data: { closed_at: new Date(), close_reason: 'answered' } });
    const { ensureIncident } = await import('../incidents');
    const make = () => prisma.$transaction((tx) => ensureIncident(tx, { siteId: site2Id, clientId, domain: HOST2, source: 'bast', at: new Date() }));
    const [a, b] = await Promise.all([make(), make()]);
    expect(a.id).toBe(b.id);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
  });
});
