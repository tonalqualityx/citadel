import type { ApiEndpoint } from './index';

/**
 * Priority rework (project 76f2a754; spec ~/Documents/projects/priority-rework/spec.md section 9). Mike's list, built from
 * live reads: his session, the front-session lane key and the bast lane key only; every other caller gets 404 not_found.
 * Every response is no-store. The lines route is task 74d489ab; the run routes are task 6f6fe575.
 */

const line = {
  unit_key: 'string (project:<uuid> | person:contact:<uuid> | person:email:<address> | person:client:<uuid> | item:<ref>)',
  kind: 'project|person|item',
  title: 'string (the project name, the person, or the item)',
  client_id: 'uuid|null',
  project_id: 'uuid|null',
  site_id: 'uuid|null',
  money: { amount: 'number|null', basis: 'scheduled_invoice|milestone|fixed_budget|unpaid_invoice|none|unknown', at_finish: 'boolean' },
  still: { since: 'ISO-8601|null', days: 'number|null', basis: 'movement|waiting_since|created' },
  waits_on: { who: 'mike|client|staff|agent|nobody', name: 'string|null', since: 'ISO-8601|null' },
  move: {
    ref: 'string (task:<uuid> | question:<uuid> | thread:<account>:<id> | site:<uuid> | note:<uuid>)',
    text: 'string (his one next action; never "send" unless the draft is proven to answer the ask)',
    ask_kind: 'decide|answer|review|send|do|read',
    minutes: 'number',
    minutes_basis: 'estimate|energy|learned|default',
    real_action: 'boolean (false while a draft is unchecked)',
  },
  members: ['string (every item of his folded into the line, move first)'],
  checked_at: 'ISO-8601',
};

export const priorityEndpoints: ApiEndpoint[] = [
  {
    path: '/api/priority/lines',
    group: 'priority',
    methods: [
      {
        method: 'GET',
        summary:
          'Mike\'s lines, built now from live reads: one per project, person or single item with a move of his. With project_id or unit_key, only that unit, also when he has no move in it (move null). Owner session, front session, bast lane.',
        auth: 'required',
        queryParams: [
          { name: 'project_id', type: 'uuid', required: false, description: 'only this project\'s line, with move null when he has nothing in it' },
          { name: 'unit_key', type: 'string', required: false, description: 'only this unit (project:<uuid>, person:..., item:<ref>)' },
        ],
        responseExample: { built_at: 'ISO-8601', lines: [line] },
        responseNotes:
          'Every field is read at build time: money from scheduled invoices, milestones, a fixed budget or the unpaid invoice an item chases; still from the project\'s last movement or the oldest wait; waits_on from the project\'s top blocker. Never a stored next step. Lines come in unit key order, not ranked. 404 not_found for any other caller.',
      },
    ],
  },
];

const rankedUnit = {
  line: 'object (a line, as /api/priority/lines; after-6pm words added to a held site update\'s move text)',
  rung: 'string (one of the 24 ladder rungs, e.g. crisis | risk_cut | finish_step | client_waiting | clutter)',
  tier: 'number|null (1 to 3; null for internal work and a lead with no client)',
  shifted_index: 'number',
  sort_key: ['number|string'],
  why: ['string (reasons, never shown to Mike)'],
  position: 'number (0 is the top)',
};

const run = {
  id: 'uuid',
  owner_user_id: 'uuid',
  date: 'string (YYYY-MM-DD, Mike\'s local date)',
  kind: 'morning|preview',
  ruleset: 'string (v2)',
  built_at: 'ISO-8601',
  units: [rankedUnit],
  groups: [{ key: 'now|today|quick|new', label: 'string', unit_keys: ['string'] }],
  day: { date: 'YYYY-MM-DD', timezone: 'string', free_minutes: 'number', leave_at: 'ISO-8601|null', meetings: [{ event_id: 'string', title: 'string', starts_at: 'ISO-8601', ends_at: 'ISO-8601', external: 'boolean', prep_unit_key: 'string|null' }], deep_unit_key: 'string|null' },
  counts: { moving_without_you: 'number', waiting_on_others: 'number', held_for_admin_day: 'number' },
  message_text: 'string|null',
  delivered_at: 'ISO-8601|null',
  delivery: { path: 'tmux|fallback', detail: 'string' },
  created_at: 'ISO-8601',
  updated_at: 'ISO-8601',
};

priorityEndpoints.push(
  {
    path: '/api/priority/runs',
    group: 'priority',
    methods: [
      {
        method: 'POST',
        summary: 'Build Mike\'s ranking now (pool, lines, ladder v2, day), store it as a run, and for a morning run publish it to the board. Front session and bast lane.',
        auth: 'required',
        bodySchema: [
          { name: 'kind', type: 'string', required: true, description: 'morning | preview' },
          { name: 'force', type: 'boolean', required: false, description: 'build a new morning run even when one exists for today' },
        ],
        responseExample: { run, board: { board: 'written|not_built', version: 'number' } },
        responseNotes: '201 with the new run. A second morning call on the same date answers the existing run with 200 and existing: true, unless force. board is null for a preview. 404 not_found for any other caller.',
      },
      {
        method: 'GET',
        summary: 'Runs between two of Mike\'s local dates, inclusive, newest first. Owner session, front session, bast lane.',
        auth: 'required',
        queryParams: [
          { name: 'from', type: 'string', required: false, description: 'YYYY-MM-DD' },
          { name: 'to', type: 'string', required: false, description: 'YYYY-MM-DD' },
          { name: 'kind', type: 'string', required: false, description: 'morning | preview' },
        ],
        responseExample: { runs: [run] },
        responseNotes: 'At most 200 rows.',
      },
    ],
  },
  {
    path: '/api/priority/runs/:id',
    group: 'priority',
    methods: [
      {
        method: 'PATCH',
        summary: 'The daily message job writes back the text it delivered, once per run. Front session and bast lane.',
        auth: 'required',
        bodySchema: [
          { name: 'message_text', type: 'string', required: true, description: 'the message as delivered' },
          { name: 'delivered_at', type: 'ISO-8601', required: true, description: 'when it was delivered' },
          { name: 'delivery', type: 'object', required: true, description: '{ path: tmux | fallback, detail: string }' },
        ],
        responseExample: { run },
        responseNotes: '409 already_delivered on a second write. 404 not_found for an unknown run.',
      },
    ],
  },
  {
    path: '/api/priority/today',
    group: 'priority',
    methods: [
      {
        method: 'GET',
        summary: 'Today\'s morning run: the one source for the dashboard and the 5am message. Owner session, front session, bast lane.',
        auth: 'required',
        responseExample: { run },
        responseNotes: '404 not_built when no morning run exists for Mike\'s local date.',
      },
    ],
  },
  {
    path: '/api/priority/rank',
    group: 'priority',
    methods: [
      {
        method: 'GET',
        summary: 'A fresh rank, built now and not stored. With against_run, also the units that outrank everything still open today. Owner session, front session, bast lane.',
        auth: 'required',
        queryParams: [{ name: 'against_run', type: 'uuid', required: false, description: 'the run to compare against (usually today\'s morning run)' }],
        responseExample: { built_at: 'ISO-8601', units: [rankedUnit], outranks: [rankedUnit] },
        responseNotes: 'outranks holds units new since the run (not among its now, today and quick units nor on today\'s board) that rank above every unit still open in those groups and every open board card. Crisis units never appear in it. 404 not_found for an unknown run.',
      },
    ],
  },
);
