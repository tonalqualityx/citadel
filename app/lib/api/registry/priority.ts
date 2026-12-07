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
