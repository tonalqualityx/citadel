/**
 * Sets the tiers Mike named (interview question 19, 2026-12-06; priority spec 3.1, task aa974f63) through the Citadel
 * API, so each one is stamped reviewed by the token's user exactly as a person setting it on the page would be.
 *
 * Default: DRY RUN. Lists every match, every change and every refused name (missing or ambiguous). Writes nothing.
 * --apply: PATCHes each change that is not already in place. Reversible: a tier is set back the same way.
 *
 * Run from app/ (production ships no scripts/, so this runs from a dev checkout against the live API):
 *   TS_NODE_BASEURL=. npx ts-node -r tsconfig-paths/register --transpile-only \
 *     --compiler-options '{"module":"CommonJS","moduleResolution":"node"}' scripts/priority/set-named-tiers.ts [--apply]
 * Env: CITADEL_API (default https://citadel.becomeindelible.com/api), CITADEL_TOKEN_FILE (default ~/.citadel-bast-token).
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { resolveNamedTiers, type NamedRecord } from '@/lib/priority/named-tiers';

const API = process.env.CITADEL_API ?? 'https://citadel.becomeindelible.com/api';
const TOKEN = readFileSync(process.env.CITADEL_TOKEN_FILE ?? join(homedir(), '.citadel-bast-token'), 'utf8').trim();
const apply = process.argv.includes('--apply');

async function call(path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

function records(rows: Array<Record<string, unknown>>): NamedRecord[] {
  return rows.map((r) => {
    if (typeof r.tier !== 'number') throw new Error('The API returns no tier yet: deploy the tiers migration first.');
    return { id: String(r.id), name: String(r.name), tier: r.tier, tier_reviewed: r.tier_reviewed === true, parent_agency_id: (r.parent_agency_id as string | null) ?? null };
  });
}

async function main() {
  const c = (await call('/clients?limit=1000')) as { clients: Array<Record<string, unknown>> };
  const s = (await call('/sites?limit=1000')) as { sites: Array<Record<string, unknown>> };
  const { changes, problems } = resolveNamedTiers(records(c.clients), records(s.sites));

  for (const ch of changes) {
    const was = `${ch.from}${ch.fromReviewed ? '' : ' (not reviewed)'}`;
    console.log(`${ch.unchanged ? 'same ' : apply ? 'SET  ' : 'would'} ${ch.kind.padEnd(6)} ${ch.name}  tier ${was} -> ${ch.to}   [Mike: ${ch.said}]`);
  }
  for (const p of problems) console.log(`REFUSED ${p.target.kind} "${p.target.name}" [Mike: ${p.target.said}]: ${p.reason}${p.matches.length ? ` (${p.matches.join(', ')})` : ''}`);

  if (!apply) {
    console.log(`\nDry run: ${changes.filter((x) => !x.unchanged).length} to set, ${problems.length} refused. Re-run with --apply.`);
    return;
  }
  let n = 0;
  for (const ch of changes.filter((x) => !x.unchanged)) {
    const out = (await call(`/${ch.kind === 'client' ? 'clients' : 'sites'}/${ch.id}`, { method: 'PATCH', body: JSON.stringify({ tier: ch.to }) })) as Record<string, unknown>;
    if (out.tier !== ch.to || out.tier_reviewed !== true) throw new Error(`${ch.kind} ${ch.name}: PATCH returned tier ${out.tier}, reviewed ${out.tier_reviewed}`);
    n++;
  }
  console.log(`\nApplied ${n}. ${problems.length} refused.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
