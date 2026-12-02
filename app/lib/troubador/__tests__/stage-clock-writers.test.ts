/**
 * The stage clock guard (content pipeline spec 3.1, task c68ba92d). Every write of an article's status or a run's stage
 * goes through lib/troubador/stage-clock.ts, so the board always knows when a piece entered its stage. This reads every
 * non-test .ts file under app/ and lib/ and fails when an article or troubadorRun update writes status or stage without
 * the helper: a literal status/stage key in its data, or a data variable whose .status/.stage is assigned, or any status
 * or stage write in a file that does not import stage-clock.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..');
const DIRS = ['app', 'lib'];
const CALL = /\.(article|troubadorRun)\.(update|updateMany|upsert)\(/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !/\.test\.ts$/.test(p)) out.push(p);
  }
  return out;
}

/** The text between the bracket at `open` and its match. */
function balanced(src: string, open: number): string {
  const pair: Record<string, string> = { '(': ')', '{': '}' };
  const close = pair[src[open]];
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === src[open]) depth++;
    else if (src[i] === close && --depth === 0) return src.slice(open + 1, i);
  }
  return src.slice(open + 1);
}

/** The data argument of one update call: an object literal's text, or an identifier. */
function dataOf(args: string): { literal?: string; ident?: string } | null {
  const m = /\bdata\s*:\s*/.exec(args);
  if (!m) return null;
  const at = m.index + m[0].length;
  if (args[at] === '{') return { literal: balanced(args, at) };
  const id = /^[A-Za-z_$][\w$]*/.exec(args.slice(at));
  if (id && args[at + id[0].length] !== '(') return { ident: id[0] };
  return { literal: args.slice(at, at + 200) };
}

export function findViolations(file: string, src: string): string[] {
  const out: string[] = [];
  const imports = /from ['"]@\/lib\/troubador\/stage-clock['"]/.test(src) || /from ['"]\.\/stage-clock['"]/.test(src);
  for (const m of src.matchAll(CALL)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const data = dataOf(balanced(src, open));
    if (!data) continue;
    const line = src.slice(0, m.index).split('\n').length;
    let names = false;
    if (data.literal !== undefined) {
      if (/(^|[\s{,])(status|stage)\s*:/.test(data.literal)) out.push(`${file}:${line} writes ${m[1]} status/stage as a literal key; use stage-clock`);
      names = /\b(status|stage)\b|StatusData|StageData/.test(data.literal);
    } else if (data.ident) {
      const assigns = new RegExp(`\\b${data.ident}\\.(status|stage)\\s*=[^=]|\\b${data.ident}\\[['"](status|stage)['"]\\]\\s*=`);
      if (assigns.test(src)) out.push(`${file}:${line} assigns ${data.ident}.status/stage directly; use stage-clock`);
      names = new RegExp(`Object\\.assign\\(\\s*${data.ident}\\s*,\\s*(articleStatusData|runStageData)`).test(src);
    }
    if (names && !imports) out.push(`${file}:${line} writes ${m[1]} status/stage without importing stage-clock`);
  }
  return out;
}

describe('every Troubador status and stage writer uses the stage clock', () => {
  const files = DIRS.flatMap((d) => walk(join(ROOT, d)));

  it('finds the writers it guards (the scan is not vacuous)', () => {
    let calls = 0;
    for (const f of files) calls += [...readFileSync(f, 'utf8').matchAll(CALL)].length;
    expect(calls).toBeGreaterThanOrEqual(12);
  });

  it('no writer sets status or stage outside the helper', () => {
    const violations = files.flatMap((f) => findViolations(relative(ROOT, f), readFileSync(f, 'utf8')));
    expect(violations).toEqual([]);
  });

  it('catches the shapes it is meant to catch', () => {
    expect(findViolations('x.ts', "await prisma.article.update({ where: { id }, data: { status: 'approved' } });").length).toBeGreaterThan(0);
    expect(findViolations('x.ts', "await tx.troubadorRun.update({ where: { id }, data: { stage: 'done', ready: true } });").length).toBeGreaterThan(0);
    expect(findViolations('x.ts', "const u: any = {}; u.status = 'x'; await prisma.article.update({ where: { id }, data: u });")).toHaveLength(1);
    expect(findViolations('x.ts', "await prisma.article.update({ where: { id }, data: { body }, select: { status: true } });")).toEqual([]);
    expect(findViolations('x.ts', "await prisma.article.update({ where: { id }, data: runStageData(a, b) });")).toHaveLength(1);
    expect(
      findViolations('x.ts', "import { runStageData } from '@/lib/troubador/stage-clock';\nawait prisma.troubadorRun.update({ where: { id }, data: runStageData(a, b) });")
    ).toEqual([]);
  });
});
