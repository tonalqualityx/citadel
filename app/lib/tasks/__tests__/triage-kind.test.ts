import { describe, it, expect } from 'vitest';
import { planRelease, describeRelease, NEEDS_WHY_LINE, PM_RELEASE_TAG, RELEASE_REFUSALS, TRIAGE_KINDS, uncoveredRisksOf, type ReleaseInput } from '../triage-kind';

const BAST = 'bast-id';
const P = (status: string) => ({ id: 'p1', name: 'Stronghold', status });
const base = (over: Partial<ReleaseInput>): ReleaseInput => ({ kind: 'task', assignee_id: null, assignee_name: null, project: null, bast_id: BAST, has_why: true, ...over });

const SYSTEM_WORDS = /not_started|not started|kickoff|needs-pm-release|from-triage|held-for|lane|office manager|tagged|assigned to/i;

describe('planRelease: the line and the effects come from one function', () => {
  it('no kind: not ready, the line says Not sorted yet, no effects', () => {
    const r = planRelease(base({ kind: null }));
    expect(r).toMatchObject({ ready: false, block: 'unsorted', line: 'Not sorted yet', effects: null });
  });

  it('project_setup on a queue project: data and the exact sentence; no hold tag is added', () => {
    const r = planRelease(base({ kind: 'project_setup', project: P('queue'), assignee_id: 'someone' }));
    expect(r.effects).toMatchObject({ to_status: 'not_started', assign_dox: true, add_tags: ['kickoff', 'from-triage'], project_to_ready: true, starts_project: true, lands_on: 'Dox', lands_on_dox: true });
    expect(r.effects!.add_tags).not.toContain(PM_RELEASE_TAG);
    expect(r.line).toBe('Starts the project: hands Stronghold to Dox to set up, creating and assigning every task.');
  });

  it('project_setup on an already live project does not say it starts the project', () => {
    const r = planRelease(base({ kind: 'project_setup', project: P('in_progress') }));
    expect(r.effects).toMatchObject({ project_to_ready: false, starts_project: false });
    expect(r.line).not.toContain('Starts the project');
    expect(r.line).toBe('Hands Stronghold to Dox to set up, who creates and assigns every task.');
  });

  it('project_setup with no project linked releases to Dox, who creates the project from the card', () => {
    const r = planRelease(base({ kind: 'project_setup' }));
    expect(r).toMatchObject({ ready: true, block: null });
    expect(r.effects).toMatchObject({ to_status: 'not_started', assign_dox: true, add_tags: ['kickoff', 'from-triage'], project_to_ready: false, starts_project: false, project_name: null, lands_on: 'Dox', lands_on_dox: true });
    expect(r.line).toBe('Hands this to Dox, who creates the project from this card, then creates and assigns every task.');
  });

  it('project_setup is refused for a quote project and a closed project, and the line says why', () => {
    expect(planRelease(base({ kind: 'project_setup', project: P('quote') }))).toMatchObject({ ready: false, block: 'still_quote', effects: null });
    expect(planRelease(base({ kind: 'project_setup', project: P('quote') })).line).toContain('still a quote');
    for (const s of ['cancelled', 'done', 'suspended']) expect(planRelease(base({ kind: 'project_setup', project: P(s) }))).toMatchObject({ ready: false, block: 'project_closed' });
  });

  it('task, reusable_tool, rule_proposal: the exact sentence on Dox (nobody or Bast assigned), and on a person', () => {
    for (const kind of ['task', 'reusable_tool', 'rule_proposal'] as const) {
      const wording = kind === 'rule_proposal' ? ' Releasing approves the wording on this card.' : '';
      for (const assignee_id of [null, BAST]) {
        const r = planRelease(base({ kind, assignee_id }));
        expect(r.effects).toMatchObject({ to_status: 'not_started', assign_dox: true, add_tags: ['from-triage'], project_to_ready: false, lands_on: 'Dox', lands_on_dox: true });
        expect(r.line).toBe(`Hands this to Dox.${wording}`);
      }
      const owned = planRelease(base({ kind, assignee_id: 'u1', assignee_name: 'Sabeen' }));
      expect(owned.effects).toMatchObject({ assign_dox: false, add_tags: ['from-triage'], lands_on: 'Sabeen', lands_on_dox: false });
      expect(owned.line).toBe(`Hands this to Sabeen.${wording}`);
    }
  });

  it('project_addition names its project; a quote project refuses every non-setup kind', () => {
    expect(planRelease(base({ kind: 'project_addition', project: P('in_progress') })).line).toBe('Adds this to Stronghold and hands it to Dox.');
    expect(planRelease(base({ kind: 'project_addition', project: P('ready'), assignee_id: 'u1', assignee_name: 'Sabeen' })).line).toBe('Adds this to Stronghold and hands it to Sabeen.');
    expect(planRelease(base({ kind: 'project_addition', project: P('queue') })).line).toBe('Adds this to Stronghold and hands it to Dox. Starts Stronghold, which was waiting in the queue.');
    for (const kind of ['task', 'project_addition', 'reusable_tool', 'rule_proposal'] as const) {
      expect(planRelease(base({ kind, project: P('quote') }))).toMatchObject({ ready: false, block: 'still_quote' });
    }
  });

  it('every non-setup kind on a queued project starts that project, so Dox can write to it (the Herba admin speed card, 2026-11-24)', () => {
    for (const kind of ['task', 'project_addition', 'reusable_tool', 'rule_proposal'] as const) {
      const r = planRelease(base({ kind, project: P('queue') }));
      expect(r.effects, kind).toMatchObject({ to_status: 'not_started', project_to_ready: true, starts_project: true, starts_project_name: 'Stronghold' });
      expect(r.line, kind).toContain('Starts Stronghold, which was waiting in the queue.');
      expect(r.details, kind).toContain('Stronghold goes from queue to ready');
      for (const status of ['ready', 'in_progress', 'review']) {
        const live = planRelease(base({ kind, project: P(status) }));
        expect(live.effects, `${kind} ${status}`).toMatchObject({ project_to_ready: false, starts_project: false, starts_project_name: null });
        expect(live.line, `${kind} ${status}`).not.toContain('Starts');
      }
    }
    // a closed card never starts anything
    expect(planRelease(base({ kind: 'question_only', project: P('queue') })).effects).toMatchObject({ project_to_ready: false, starts_project: false });
  });

  it('question_only closes the card and says the questions and answers stay', () => {
    const r = planRelease(base({ kind: 'question_only', assignee_id: 'u1' }));
    expect(r.effects).toMatchObject({ to_status: 'done', assign_dox: false, add_tags: [], project_to_ready: false, closes_card: true, lands_on: null });
    expect(r.line).toBe('Closes this card. The questions and your answers stay on it.');
  });

  it('every ready plan has effects and every blocked plan has a refusal with a plain sentence', () => {
    for (const kind of [...TRIAGE_KINDS, null]) {
      const r = planRelease(base({ kind, project: P('queue') }));
      expect(r.ready).toBe(r.effects !== null);
      expect(r.ready).toBe(r.block === null);
    }
    for (const b of Object.values(RELEASE_REFUSALS)) {
      expect(b.status).toBe(409);
      expect(b.message).not.toMatch(/[–—]/);
    }
    expect(RELEASE_REFUSALS.still_quote.message).toBe('That project is still a quote. Nothing was released.');
  });
});

describe('planRelease: questions, site and the worker hold', () => {
  const SITE = { id: 's1', name: 'stronghold.example' };

  it('says how many questions go ahead and how many wait, and that the card stays flagged until answered', () => {
    const r = planRelease(base({ kind: 'task', open_go: 2, open_wait: 1 }));
    expect(r.effects?.questions).toEqual({ go: 2, wait: 1, stay: 0 });
    expect(r.line).toContain('2 open questions go ahead with the recommendation.');
    expect(r.line).toContain('1 open question waits for you; the card stays flagged for you until you answer.');
    expect(planRelease(base({ kind: 'task', open_go: 1 })).line).toContain('1 open question goes ahead with the recommendation.');
    expect(planRelease(base({ kind: 'task' })).line).not.toContain('open question');
    const closed = planRelease(base({ kind: 'question_only', open_go: 1, open_wait: 2 }));
    expect(closed.effects?.questions).toEqual({ go: 0, wait: 0, stay: 3 });
    expect(closed.line).toBe('Closes this card. The questions and your answers stay on it. 3 open questions stay unanswered.');
    expect(planRelease(base({ kind: 'question_only', open_wait: 1 })).line).toContain('1 open question stays unanswered.');
  });

  it('names the client site, and says nothing when there is none', () => {
    expect(planRelease(base({ kind: 'task', site: SITE })).line).toContain('The work is on stronghold.example.');
    expect(planRelease(base({ kind: 'task' })).line).not.toMatch(/site|internal|The work is on/i);
    expect(planRelease(base({ kind: 'project_setup', project: P('queue'), site: SITE })).line).toContain('The work is on stronghold.example.');
    expect(planRelease(base({ kind: 'question_only', site: SITE })).line).not.toContain('The work is on');
  });

  it('the Details lines carry the technical facts the sentence leaves out', () => {
    const r = planRelease(base({ kind: 'project_setup', project: P('queue') }));
    expect(r.details).toEqual(['Status: Not started', 'Assigned to Dox', 'Tags added: kickoff, from-triage', 'Stronghold goes from queue to ready']);
    expect(r.line).not.toMatch(SYSTEM_WORDS);
  });
});

/**
 * The truth guarantee at the pure level: for every combination, each effect that matters to the owner has its phrase in the
 * sentence when it is on, and the phrase is absent when it is off. The integration test then compares the same effects with the database.
 */
describe('planRelease: every effect has its phrase, present exactly when the effect is', () => {
  const SITE = { id: 's1', name: 'stronghold.example' };
  const cases: ReleaseInput[] = [];
  for (const kind of TRIAGE_KINDS)
    for (const assignee of [null, BAST, 'u1'])
      for (const status of ['none', 'queue', 'in_progress'])
          for (const site of [null, SITE])
            for (const [go, wait] of [[0, 0], [2, 0], [0, 1], [1, 3]])
              cases.push(base({ kind, assignee_id: assignee, assignee_name: assignee === 'u1' ? 'Sabeen' : null, project: status === 'none' ? null : P(status), site, open_go: go, open_wait: wait }));

  it('runs the whole table', () => {
    let ran = 0;
    for (const input of cases) {
      const r = planRelease(input);
      if (!r.ready || !r.effects) continue;
      ran += 1;
      const fx = r.effects;
      const line = r.line;
      const label = JSON.stringify(input);
      const has = (re: RegExp) => re.test(line);
      // the sentence is exactly what describeRelease says of the data, and says no system word
      expect(line, label).toBe(describeRelease(fx));
      expect(line, label).not.toMatch(SYSTEM_WORDS);
      // who it lands on
      if (fx.closes_card) expect(has(/^Closes this card\./), label).toBe(true);
      else if (fx.kind !== 'project_setup') expect(has(new RegExp(`hands (this|it) to ${fx.lands_on}\\b`, 'i')), label).toBe(true);
      expect(has(/Closes this card/), label).toBe(fx.closes_card);
      expect(has(/The questions and your answers stay on it/), label).toBe(fx.closes_card);
      // project made ready / set up by Dox
      expect(has(/^Starts the project:/), label).toBe(fx.kind === 'project_setup' && fx.project_to_ready);
      expect(has(/Starts Stronghold, which was waiting in the queue\./), label).toBe(fx.kind !== 'project_setup' && fx.project_to_ready);
      // a queued project starts whenever the card goes on to be worked; a closed card starts nothing
      expect(fx.project_to_ready, label).toBe(!fx.closes_card && input.project?.status === 'queue');
      expect(fx.starts_project, label).toBe(fx.project_to_ready);
      expect(has(/to Dox to set up/), label).toBe(fx.kind === 'project_setup' && !!input.project);
      // a project card with no project: Dox creates the project from the card
      expect(has(/creates the project from this card/), label).toBe(fx.kind === 'project_setup' && !input.project);
      // lands on Dox: the card is handed to him, no hold tag, and the old hold sentence is gone
      expect(fx.add_tags, label).not.toContain(PM_RELEASE_TAG);
      expect(has(/Nothing begins until/), label).toBe(false);
      expect(has(/ to do\./), label).toBe(false);
      expect(fx.assign_dox, label).toBe(fx.lands_on_dox);
      // the project an addition goes to
      expect(has(/Adds this to /), label).toBe(fx.kind === 'project_addition' && !!input.project);
      // the site
      expect(has(/The work is on /), label).toBe(!fx.closes_card && !!input.site);
      expect(fx.site_name, label).toBe(fx.closes_card ? null : (input.site?.name ?? null));
      // the questions
      expect(has(/questions? go(es)? ahead with the recommendation\./), label).toBe(fx.questions.go > 0);
      expect(has(/waits? for you; the card stays flagged for you until you answer\./), label).toBe(fx.questions.wait > 0);
      expect(has(/stays? unanswered\./), label).toBe(fx.questions.stay > 0);
      // approves the wording
      expect(has(/Releasing approves the wording on this card\./), label).toBe(fx.approves_wording);
      expect(fx.approves_wording, label).toBe(fx.kind === 'rule_proposal');
    }
    expect(ran).toBeGreaterThan(400);
  });
});

describe('planRelease: no card is released without a why (Mike, 2026-11-28)', () => {
  it('every kind with no why: not ready, block no_why, the line says Needs a why, no effects', () => {
    for (const kind of TRIAGE_KINDS) {
      const r = planRelease(base({ kind, has_why: false }));
      expect(r).toMatchObject({ ready: false, block: 'no_why', effects: null, details: [] });
      expect(r.line).toBe(NEEDS_WHY_LINE);
      expect(r.line.startsWith('Needs a why')).toBe(true);
    }
  });
  it('a project card with no project and no why is refused too', () => {
    expect(planRelease(base({ kind: 'project_setup', has_why: false }))).toMatchObject({ ready: false, block: 'no_why' });
  });
  it('an unsorted card says Not sorted yet first, whether or not it has a why', () => {
    expect(planRelease(base({ kind: null, has_why: false }))).toMatchObject({ block: 'unsorted' });
  });
  it('the same card with a why is ready', () => {
    expect(planRelease(base({ kind: 'task', has_why: true }))).toMatchObject({ ready: true, block: null });
  });
  it('the refusal is a 409 needs_why with a plain reason', () => {
    expect(RELEASE_REFUSALS.no_why).toEqual({ status: 409, code: 'needs_why', message: expect.stringContaining('needs a why') });
    expect(RELEASE_REFUSALS.no_why.message).toContain('Nothing was released');
  });
});

describe('planRelease: no card is released while its plan holds an uncovered risk (project d2897406, 2026-12-16)', () => {
  it('every kind with an uncovered risk: not ready, block uncovered_risk, the line names each risk, no effects', () => {
    for (const kind of TRIAGE_KINDS) {
      const r = planRelease(base({ kind, project: P('ready'), uncovered_risks: ['Components build but are broken', 'Launch slips past the holiday'] }));
      expect(r).toMatchObject({ ready: false, block: 'uncovered_risk', effects: null, details: [] });
      expect(r.line).toBe('Needs a check for each risk: Components build but are broken, Launch slips past the holiday');
    }
  });
  it('the why comes first: a card with no why and an uncovered risk is refused for the why', () => {
    expect(planRelease(base({ kind: 'task', has_why: false, uncovered_risks: ['x'] }))).toMatchObject({ block: 'no_why' });
  });
  it('no risks, or every risk covered, releases as before', () => {
    const before = planRelease(base({ kind: 'task' }));
    expect(planRelease(base({ kind: 'task', uncovered_risks: [] }))).toEqual(before);
    expect(before).toMatchObject({ ready: true, block: null });
  });
  it('the refusal is a 409 uncovered_risk that says nothing was released and asks for the check in covered_by', () => {
    expect(RELEASE_REFUSALS.uncovered_risk.status).toBe(409);
    expect(RELEASE_REFUSALS.uncovered_risk.code).toBe('uncovered_risk');
    expect(RELEASE_REFUSALS.uncovered_risk.message).toContain('Nothing was released');
    expect(RELEASE_REFUSALS.uncovered_risk.message).toContain('covered_by');
  });
  it('uncoveredRisksOf counts only risks marked uncovered with no covered_by, leaving out other sections and lines marked wrong', () => {
    const rows = [
      { section: 'risks', data: { risk: 'Broken components', uncovered: true }, wrong_at: null },
      { section: 'risks', data: { risk: 'Late copy', covered_by: 'Copy review task before build' }, wrong_at: null },
      { section: 'risks', data: { risk: 'Marked wrong', uncovered: true }, wrong_at: new Date() },
      { section: 'requirements', data: { text: 'Not a risk', uncovered: true }, wrong_at: null },
      { section: 'risks', data: { risk: '  Slow host  ', uncovered: true, covered_by: '' }, wrong_at: null },
    ];
    expect(uncoveredRisksOf(rows)).toEqual(['Broken components', 'Slow host']);
    expect(uncoveredRisksOf([])).toEqual([]);
  });
});
