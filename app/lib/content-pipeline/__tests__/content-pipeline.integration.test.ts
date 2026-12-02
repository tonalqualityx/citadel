/**
 * The content pipeline feed against a scratch Postgres (task c68ba92d): the intake's upsert, stage move, stale report,
 * fault, end and replaces; the migration's backfill of the Troubador stage clocks on a fixture; and loadBoard reading
 * real Troubador rows, a monthly card chain and reported pieces; and the fault sweep (task 536b99b3): one fix card per
 * fault, no duplicate on a second sweep, the link on the stalled card, a linked job-watch card, the clear comment. Skips unless DATABASE_URL names the scratch database.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH, anyUser } from '@/lib/engine/__tests__/seed';
import { applyReport, parseReport } from '../intake';
import { loadBoard } from '../board';
import { faultTag, sweepContentFaults } from '../faults';

const TAG = `cpf${Date.now().toString(36)}`;
const P = (s: string) => `${TAG}-${s}`;
const now = new Date();
const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const report = (body: Record<string, unknown>, at = now) => applyReport(prisma, parseReport(body), at);

describe.skipIf(!SCRATCH)('content pipeline feed (real database)', () => {
  let clientId = '';
  let siteId = '';
  let runId = '';
  let earlyRunId = '';
  let userId = '';
  const articleIds: Record<string, string> = {};
  const taskIds: string[] = [];

  beforeAll(async () => {
    userId = (await anyUser()).id;
    const client = await prisma.client.create({ data: { name: `Feed ${TAG}`, type: 'direct', status: 'active' } });
    clientId = client.id;
    const site = await prisma.site.create({ data: { name: `${TAG}.example.test`, url: `https://${TAG}.example.test`, client_id: client.id } });
    siteId = site.id;
    const run = await prisma.troubadorRun.create({
      data: { client_id: clientId, site_id: siteId, title: 'Feed run', stage: 'in_production', stage_changed_at: minsAgo(60 * 24 * 3), assignee_id: userId },
    });
    runId = run.id;
    const early = await prisma.troubadorRun.create({ data: { client_id: clientId, site_id: siteId, title: 'Early run', stage: 'planning', assignee_id: userId } });
    earlyRunId = early.id;
    const mk = async (slug: string, status: string, changed: Date, extra: Record<string, unknown> = {}) => {
      const a = await prisma.article.create({
        data: { run_id: runId, client_id: clientId, site_id: siteId, slug: `${TAG}-${slug}`, title: `Article ${slug}`, status: status as never, status_changed_at: changed, ...extra },
      });
      articleIds[slug] = a.id;
    };
    await mk('fresh', 'drafting', minsAgo(30));
    await mk('stuck', 'drafting', minsAgo(60 * 30));
    await mk('review', 'in_review', minsAgo(60));
    await mk('dropped', 'dropped', minsAgo(60));
    await mk('oldpub', 'published', minsAgo(60 * 24 * 10));
  });

  afterAll(async () => {
    await prisma.contentPiece.deleteMany({ where: { piece_key: { startsWith: TAG } } });
    await prisma.taskReceipt.deleteMany({ where: { task_id: { in: taskIds } } });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
    await prisma.article.deleteMany({ where: { client_id: clientId } });
    await prisma.troubadorRun.deleteMany({ where: { client_id: clientId } });
    await prisma.activityLog.deleteMany({ where: { entity_name: { startsWith: TAG } } });
    await prisma.site.deleteMany({ where: { id: siteId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
  });

  describe('the intake', () => {
    it('a new piece needs a title, then lands at its stage with one event', async () => {
      await expect(report({ pipeline: 'knt', piece: P('run'), stage: 'research' })).rejects.toMatchObject({ statusCode: 400, code: 'title_required' });
      const r = await report({ pipeline: 'knt', piece: P('run'), title: 'Briefings for today', stage: 'research', run: 'today' }, minsAgo(10));
      expect(r.changed).toBe(true);
      expect(r.piece).toMatchObject({ ref: `reported:knt:${P('run')}`, stage: { key: 'research' }, holder: { kind: 'system', name: 'KNT daily run' }, stalled: null });
      const row = await prisma.contentPiece.findUniqueOrThrow({ where: { pipeline_piece_key: { pipeline: 'knt', piece_key: P('run') } }, include: { events: true } });
      expect(row.run_key).toBe('today');
      expect(row.events).toHaveLength(1);
    });

    it('a stage move sets the stage clock and writes an event; the same stage again changes nothing', async () => {
      const r = await report({ pipeline: 'knt', piece: P('run'), stage: 'writing' }, minsAgo(5));
      expect(r.changed).toBe(true);
      expect(r.piece?.stage.key).toBe('writing');
      expect(r.piece?.stage_started_at).toBe(minsAgo(5).toISOString());
      const again = await report({ pipeline: 'knt', piece: P('run'), stage: 'writing' }, minsAgo(4));
      expect(again.changed).toBe(false);
      const events = await prisma.contentPieceEvent.count({ where: { piece: { piece_key: P('run') } } });
      expect(events).toBe(2);
    });

    it('a report older than the current stage start changes nothing', async () => {
      const r = await report({ pipeline: 'knt', piece: P('run'), stage: 'research', fault: 'late' }, minsAgo(8));
      expect(r.changed).toBe(false);
      expect(r.piece?.stage.key).toBe('writing');
      expect(r.piece?.stalled).toBeNull();
    });

    it('a fault keeps the stage and reads stalled with the fault text; the next stage move clears it', async () => {
      const f = await report({ pipeline: 'knt', piece: P('run'), fault: 'ERROR: synthesis agent failed twice' }, minsAgo(3));
      expect(f.piece?.stage.key).toBe('writing');
      expect(f.piece?.stalled).toMatchObject({ kind: 'system', reason: 'ERROR: synthesis agent failed twice' });
      const m = await report({ pipeline: 'knt', piece: P('slug-a'), title: 'Briefing A', stage: 'deploy', run: 'today', replaces: P('run') }, minsAgo(2));
      expect(m.changed).toBe(true);
      const old = await prisma.contentPiece.findUniqueOrThrow({ where: { pipeline_piece_key: { pipeline: 'knt', piece_key: P('run') } } });
      expect(old.end_reason).toBe('replaced');
      expect(old.ended_at).not.toBeNull();
    });

    it('a terminal stage sets published_at and the URL; an end takes a piece off the board', async () => {
      const p = await report({ pipeline: 'knt', piece: P('slug-a'), stage: 'published', published_url: 'https://kratomnewstoday.com/briefings/a/' }, minsAgo(1));
      expect(p.piece?.stage.key).toBe('published');
      expect(p.piece?.links.live).toBe('https://kratomnewstoday.com/briefings/a/');
      const row = await prisma.contentPiece.findUniqueOrThrow({ where: { pipeline_piece_key: { pipeline: 'knt', piece_key: P('slug-a') } } });
      expect(row.published_at?.toISOString()).toBe(minsAgo(1).toISOString());
      await report({ pipeline: 'knt', piece: P('quiet'), title: 'Briefings, quiet day', stage: 'research' }, minsAgo(1));
      const e = await report({ pipeline: 'knt', piece: P('quiet'), end: 'no_news' });
      expect(e.changed).toBe(true);
      const board = await loadBoard(prisma, now);
      expect(board.map((x) => x.ref)).not.toContain(`reported:knt:${P('quiet')}`);
      expect(board.map((x) => x.ref)).not.toContain(`reported:knt:${P('run')}`);
      expect(board.map((x) => x.ref)).toContain(`reported:knt:${P('slug-a')}`);
    });

    it('a stage past its limit reads stalled on the board', async () => {
      await report({ pipeline: 'knt', piece: P('hung'), title: 'Hung run', stage: 'research' }, minsAgo(120));
      const v = (await loadBoard(prisma, now)).find((x) => x.ref === `reported:knt:${P('hung')}`);
      expect(v?.stalled).toMatchObject({ kind: 'system', for_minutes: 35, reason: 'No progress from KNT daily run for 2 hours' });
    });

    it('refuses bad input with its code', async () => {
      expect(() => parseReport({ pipeline: 'knt', piece: P('x'), stage: 'research', colour: 'red' })).toThrow(expect.objectContaining({ code: 'unknown_fields' }));
      await expect(report({ pipeline: 'troubador', piece: P('x'), title: 't', stage: 'drafting' })).rejects.toMatchObject({ code: 'unknown_pipeline' });
      await expect(report({ pipeline: 'nope', piece: P('x'), title: 't', stage: 'research' })).rejects.toMatchObject({ code: 'unknown_pipeline' });
      await expect(report({ pipeline: 'knt', piece: P('x'), title: 't', stage: 'nope' })).rejects.toMatchObject({ code: 'unknown_stage' });
      await expect(report({ pipeline: 'knt', piece: P('x'), title: 't', stage: 'research', at: new Date(now.getTime() + 10 * 60_000).toISOString() })).rejects.toMatchObject({ code: 'bad_time' });
      expect(() => parseReport({ pipeline: 'knt', piece: 'Bad Piece', stage: 'research' })).toThrow();
      expect(() => parseReport({ pipeline: 'knt', piece: P('x'), stage: 'research', detail: { big: 'x'.repeat(5000) } })).toThrow();
      expect(await prisma.contentPiece.count({ where: { piece_key: P('x') } })).toBe(0);
    });
  });

  describe('Troubador on the board', () => {
    it('shows live articles with their stage and holder, and leaves out dropped and long-published ones', async () => {
      const board = await loadBoard(prisma, now);
      const mine = board.filter((x) => x.client?.id === clientId);
      const byRef = new Map(mine.map((x) => [x.ref, x]));
      expect(byRef.get(`troubador:article:${articleIds.fresh}`)).toMatchObject({ stage: { key: 'drafting' }, holder: { kind: 'system', name: 'Troubador worker' }, stalled: null });
      expect(byRef.get(`troubador:article:${articleIds.stuck}`)?.stalled).toMatchObject({ kind: 'system', reason: 'No progress from Troubador worker for 30 hours' });
      expect(byRef.get(`troubador:article:${articleIds.review}`)).toMatchObject({ stage: { key: 'in_review', phase: 'review' }, holder: { kind: 'person', user_id: userId } });
      expect(byRef.has(`troubador:article:${articleIds.dropped}`)).toBe(false);
      expect(byRef.has(`troubador:article:${articleIds.oldpub}`)).toBe(false);
      expect(byRef.get(`troubador:run:${earlyRunId}`)).toMatchObject({ stage: { key: 'planning' }, holder: { kind: 'person', user_id: userId } });
      expect(byRef.has(`troubador:run:${runId}`)).toBe(false);
    });

    it('the article route writers stamp the clock (the helper, end to end through Prisma)', async () => {
      const { articleStatusData } = await import('@/lib/troubador/stage-clock');
      const before = await prisma.article.findUniqueOrThrow({ where: { id: articleIds.fresh } });
      await prisma.article.update({ where: { id: articleIds.fresh }, data: articleStatusData(before.status, 'in_review') });
      const after = await prisma.article.findUniqueOrThrow({ where: { id: articleIds.fresh } });
      expect(after.status_changed_at.getTime()).toBeGreaterThan(before.status_changed_at.getTime());
    });
  });

  describe('the monthly post chain', () => {
    it('reads the first open card as the stage, and leaves test runs out', async () => {
      const ym = '2099-01';
      const mk = async (title: string, step: string, status: string, completed: Date | null, extra: string[] = []) => {
        const t = await prisma.task.create({
          data: { title, status: status as never, completed_at: completed, tags: ['monthly-rules', `monthly-rules:${ym}`, `content-step:${step}`, ...extra], assignee_id: userId },
        });
        taskIds.push(t.id);
        return t.id;
      };
      await mk(`${TAG} sources`, 'sources', 'done', minsAgo(60));
      const kit = await mk(`${TAG} robotic`, 'robotic', 'in_progress', null);
      await mk(`${TAG} kit`, 'kit', 'not_started', null);
      await mk(`${TAG} test`, 'sources', 'not_started', null, ['test-run']);
      const v = (await loadBoard(prisma, now)).find((x) => x.ref === `chain:indelible-monthly:${ym}`);
      expect(v).toMatchObject({ stage: { key: 'robotic' }, title: 'SEO and AI search rules, January 2099', links: { open: `/tasks/${kit}` } });
      expect(v?.stage_started_at).toBe(minsAgo(60).toISOString());
    });
  });

  describe('the migration backfill', () => {
    it('sets status_changed_at from the newest logged move into the current status, else updated_at', async () => {
      const sql = readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'migrations', '20261214100000_content_pipeline_feed', 'migration.sql'), 'utf8');
      const backfill = sql.split(';').map((s) => s.trim()).filter((s) => /^(--[^\n]*\n)*\s*UPDATE "troubador_articles"/.test(s));
      expect(backfill).toHaveLength(1);
      const logged = articleIds.review;
      const t1 = minsAgo(600);
      const t2 = minsAgo(300);
      await prisma.activityLog.createMany({
        data: [
          { user_id: userId, action: 'status_changed', entity_type: 'article', entity_id: logged, entity_name: `${TAG} a`, changes: { status: { from: 'drafting', to: 'in_review' } }, created_at: t1 },
          { user_id: userId, action: 'status_changed', entity_type: 'article', entity_id: logged, entity_name: `${TAG} b`, changes: { status: { from: 'needs_revision', to: 'in_review' } }, created_at: t2 },
          { user_id: userId, action: 'status_changed', entity_type: 'article', entity_id: logged, entity_name: `${TAG} c`, changes: { status: { from: 'in_review', to: 'approved' } }, created_at: minsAgo(100) },
        ],
      });
      await prisma.$executeRawUnsafe(backfill[0]);
      const a = await prisma.article.findUniqueOrThrow({ where: { id: logged } });
      expect(a.status_changed_at.toISOString()).toBe(t2.toISOString());
      const plain = await prisma.article.findUniqueOrThrow({ where: { id: articleIds.stuck } });
      expect(plain.status_changed_at.toISOString()).toBe(plain.updated_at.toISOString());
    });
  });

  // The fault sweep (task 536b99b3; spec 7.3 and 8). It reads the whole board, so it runs in this file, after the
  // board tests above, and its cleanup removes every fault row and fix card it made before the client above is deleted.
  describe('the fault sweep', () => {
    const FTAG = `cff${Date.now().toString(36)}`;
    const FP = (s: string) => `${FTAG}-${s}`;
    const fstart = new Date();
    const fnow = () => new Date();
    const fminsAgo = (m: number) => new Date(Date.now() - m * 60_000);
    const freport = (body: Record<string, unknown>, at = fnow()) => applyReport(prisma, parseReport(body), at);
    const KEY_A = `knt:run:${FP('a')}`;
    const KEY_B = `knt:run:${FP('b')}`;
    let watchId = '';
    let preexistingWatch = 0;

    beforeAll(async () => {
      // Another open job-watch card for KNT would be linked instead of filing; the filing tests need none.
      preexistingWatch = await prisma.task.count({ where: { tags: { has: 'job-watch:knt-daily-publish' }, is_deleted: false, status: { notIn: ['done', 'abandoned'] } } });
    });

    afterEach(() => {
      delete process.env.CONTENT_FAULT_CARDS;
    });

    afterAll(async () => {
      const rows = await prisma.contentFault.findMany({ where: { fault_key: { contains: FTAG } } });
      const filed = rows.filter((r) => r.task_id && !r.task_linked).map((r) => r.task_id!);
      const ids = [...filed, ...(watchId ? [watchId] : [])];
      await prisma.comment.deleteMany({ where: { task_id: { in: ids } } });
      await prisma.task.deleteMany({ where: { id: { in: ids } } });
      await prisma.contentFault.deleteMany({ where: { fault_key: { contains: FTAG } } });
      await prisma.contentPiece.deleteMany({ where: { piece_key: { startsWith: FTAG } } });
      // Fault rows and cards other stalled scratch data made during this run.
      const others = await prisma.contentFault.findMany({ where: { created_at: { gte: fstart } } });
      const otherFiled = others.filter((r) => r.task_id && !r.task_linked).map((r) => r.task_id!);
      await prisma.comment.deleteMany({ where: { task_id: { in: otherFiled } } });
      await prisma.task.deleteMany({ where: { id: { in: otherFiled } } });
      await prisma.contentFault.deleteMany({ where: { created_at: { gte: fstart } } });
    });

    it('a simulated fault on a test piece files exactly one fix card', async () => {
      expect(preexistingWatch).toBe(0);
      await freport({ pipeline: 'knt', piece: FP('a-run'), title: 'Briefings, fault test', stage: 'research', run: FP('a') }, fminsAgo(10));
      await freport({ pipeline: 'knt', piece: FP('a-run'), fault: 'ERROR: research returned status=perplexity_quota' }, fminsAgo(5));

      const dry = await sweepContentFaults(prisma, fnow(), { dryRun: true });
      expect(dry.filed).toContainEqual({ fault_key: KEY_A, task_id: null });
      expect(await prisma.contentFault.count({ where: { fault_key: KEY_A } })).toBe(0);

      const r = await sweepContentFaults(prisma, fnow());
      const mine = r.filed.filter((f) => f.fault_key === KEY_A);
      expect(mine).toHaveLength(1);
      const card = await prisma.task.findUniqueOrThrow({ where: { id: mine[0].task_id! } });
      expect(card).toMatchObject({
        title: 'Content pipeline fault: Kratom News Today stuck at Research',
        status: 'not_started',
        assignee_id: 'ca5335e7-a374-4eff-92dc-fd67ceef2297',
        created_by_id: 'ca5335e7-a374-4eff-92dc-fd67ceef2297',
        project_id: null,
        site_id: null,
        source: 'internal',
      });
      expect(card.tags).toEqual(['content-fault', faultTag(KEY_A), 'repo:kratom-news-today']);
      expect(card.description).toContain('Reason: ERROR: research returned status=perplexity_quota');
      const rows = await prisma.contentFault.findMany({ where: { fault_key: KEY_A } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ open_key: KEY_A, task_id: card.id, task_linked: false, piece_refs: [`reported:knt:${FP('a-run')}`] });
    });

    it('a second sweep files no duplicate', async () => {
      const r = await sweepContentFaults(prisma, fnow());
      expect(r.filed.filter((f) => f.fault_key === KEY_A)).toHaveLength(0);
      expect(r.linked.filter((f) => f.fault_key === KEY_A)).toHaveLength(0);
      expect(await prisma.contentFault.count({ where: { fault_key: KEY_A } })).toBe(1);
      expect(await prisma.task.count({ where: { tags: { has: faultTag(KEY_A) } } })).toBe(1);
    });

    it('the stalled card on the board shows the link to its fix card', async () => {
      const row = await prisma.contentFault.findFirstOrThrow({ where: { fault_key: KEY_A } });
      const v = (await loadBoard(prisma, fnow())).find((x) => x.ref === `reported:knt:${FP('a-run')}`);
      expect(v?.stalled?.kind).toBe('system');
      expect(v?.fault).toMatchObject({
        id: row.id,
        task_id: row.task_id,
        task_url: `/tasks/${row.task_id}`,
        task_title: 'Content pipeline fault: Kratom News Today stuck at Research',
        task_status: 'not_started',
      });
    });

    it('a matching job-watch card is linked, not duplicated', async () => {
      const watch = await prisma.task.create({
        data: { title: `Stopped: knt-daily-publish ${FTAG}`, status: 'not_started', tags: ['job-watch', 'job-watch:knt-daily-publish'], source: 'internal' },
      });
      watchId = watch.id;
      await freport({ pipeline: 'knt', piece: FP('b-run'), title: 'Briefings, second run', stage: 'writing', run: FP('b') }, fminsAgo(10));
      await freport({ pipeline: 'knt', piece: FP('b-run'), fault: 'ERROR: synthesis agent failed twice' }, fminsAgo(4));
      const r = await sweepContentFaults(prisma, fnow());
      expect(r.linked).toContainEqual({ fault_key: KEY_B, task_id: watch.id });
      expect(r.filed.filter((f) => f.fault_key === KEY_B)).toHaveLength(0);
      expect(await prisma.task.count({ where: { tags: { has: faultTag(KEY_B) } } })).toBe(0);
      const row = await prisma.contentFault.findFirstOrThrow({ where: { open_key: KEY_B } });
      expect(row).toMatchObject({ task_id: watch.id, task_linked: true });
    });

    it('a stopped worker stalling several articles on one site files one card for them all', async () => {
      const client = await prisma.client.create({ data: { name: `Fault ${FTAG}`, type: 'direct', status: 'active' } });
      const site = await prisma.site.create({ data: { name: `${FTAG}.example.test`, url: `https://${FTAG}.example.test`, client_id: client.id } });
      const run = await prisma.troubadorRun.create({ data: { client_id: client.id, site_id: site.id, title: 'Fault run', stage: 'in_production', stage_changed_at: fminsAgo(60 * 72) } });
      try {
        for (const x of ['a', 'b', 'c']) {
          await prisma.article.create({ data: { run_id: run.id, client_id: client.id, site_id: site.id, slug: `${FTAG}-${x}`, title: `Stuck ${x}`, status: 'drafting', status_changed_at: fminsAgo(60 * 30) } });
        }
        const key = `troubador:${site.id}:drafting`;
        const r = await sweepContentFaults(prisma, fnow());
        const mine = r.filed.filter((f) => f.fault_key === key);
        expect(mine).toHaveLength(1);
        const card = await prisma.task.findUniqueOrThrow({ where: { id: mine[0].task_id! } });
        expect(card.tags).toEqual(['content-fault', faultTag(key), 'repo:bast-machine']);
        expect(card.client_id).toBe(client.id);
        expect(card.priority).toBe(2);
        const row = await prisma.contentFault.findFirstOrThrow({ where: { open_key: key } });
        expect(row.piece_refs).toHaveLength(3);
        const again = await sweepContentFaults(prisma, fnow());
        expect(again.filed.filter((f) => f.fault_key === key)).toHaveLength(0);
        const board = await loadBoard(prisma, fnow());
        const stuck = board.filter((v) => v.site_id === site.id);
        expect(stuck).toHaveLength(3);
        for (const v of stuck) {
          expect(v.fault?.task_id).toBe(card.id);
          expect(v.stalled?.reason).toBe(`Being fixed: ${card.title}`);
        }
        await prisma.comment.deleteMany({ where: { task_id: card.id } });
        await prisma.contentFault.deleteMany({ where: { fault_key: key } });
        await prisma.task.delete({ where: { id: card.id } });
      } finally {
        await prisma.article.deleteMany({ where: { run_id: run.id } });
        await prisma.troubadorRun.delete({ where: { id: run.id } });
        await prisma.site.delete({ where: { id: site.id } });
        await prisma.client.delete({ where: { id: client.id } });
      }
    });

    it('CONTENT_FAULT_CARDS=off writes nothing', async () => {
      await freport({ pipeline: 'knt', piece: FP('c-run'), title: 'Briefings, switched off', stage: 'research', run: FP('c') }, fminsAgo(10));
      await freport({ pipeline: 'knt', piece: FP('c-run'), fault: 'ERROR: off test' }, fminsAgo(3));
      process.env.CONTENT_FAULT_CARDS = 'off';
      const r = await sweepContentFaults(prisma, fnow());
      expect(r.skipped_off).toBe(true);
      expect(await prisma.contentFault.count({ where: { fault_key: `knt:run:${FP('c')}` } })).toBe(0);
      await freport({ pipeline: 'knt', piece: FP('c-run'), end: 'dropped' });
    });

    it('a cleared fault comments once on the card it filed, and none on a linked card', async () => {
      const row = await prisma.contentFault.findFirstOrThrow({ where: { open_key: KEY_A } });
      await freport({ pipeline: 'knt', piece: FP('a-run'), stage: 'writing' });
      await freport({ pipeline: 'knt', piece: FP('b-run'), stage: 'deploy' });
      const r = await sweepContentFaults(prisma, fnow());
      expect(r.cleared).toContainEqual({ fault_key: KEY_A, task_id: row.task_id });
      expect(r.cleared).toContainEqual({ fault_key: KEY_B, task_id: watchId });
      const again = await sweepContentFaults(prisma, fnow());
      expect(again.cleared.filter((c) => c.fault_key === KEY_A)).toHaveLength(0);
      const comments = await prisma.comment.findMany({ where: { task_id: row.task_id! } });
      expect(comments).toHaveLength(1);
      expect(comments[0]).toMatchObject({ user_id: 'ca5335e7-a374-4eff-92dc-fd67ceef2297', is_internal: true });
      expect(comments[0].content).toMatch(/^Cleared .*: no piece is stalled under this fault now\.$/);
      expect(await prisma.comment.count({ where: { task_id: watchId } })).toBe(0);
      const cleared = await prisma.contentFault.findUniqueOrThrow({ where: { id: row.id } });
      expect(cleared.open_key).toBeNull();
      expect(cleared.cleared_at).not.toBeNull();
    });

    it('the same fault again within a day reopens its row and card instead of filing', async () => {
      const row = await prisma.contentFault.findFirstOrThrow({ where: { fault_key: KEY_A } });
      await freport({ pipeline: 'knt', piece: FP('a-run'), fault: 'ERROR: research failed again' }, new Date(Date.now() + 1000));
      const r = await sweepContentFaults(prisma, new Date(Date.now() + 2000));
      expect(r.filed.filter((f) => f.fault_key === KEY_A)).toHaveLength(0);
      expect(r.linked).toContainEqual({ fault_key: KEY_A, task_id: row.task_id });
      expect(await prisma.contentFault.count({ where: { fault_key: KEY_A } })).toBe(1);
      expect(await prisma.task.count({ where: { tags: { has: faultTag(KEY_A) } } })).toBe(1);
    });
  });
});
