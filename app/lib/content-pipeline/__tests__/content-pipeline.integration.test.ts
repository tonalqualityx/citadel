/**
 * The content pipeline feed against a scratch Postgres (task c68ba92d): the intake's upsert, stage move, stale report,
 * fault, end and replaces; the migration's backfill of the Troubador stage clocks on a fixture; and loadBoard reading
 * real Troubador rows, a monthly card chain and reported pieces. Skips unless DATABASE_URL names the scratch database.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prisma } from '@/lib/db/prisma';
import { SCRATCH, anyUser } from '@/lib/engine/__tests__/seed';
import { applyReport, parseReport } from '../intake';
import { loadBoard } from '../board';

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
});
