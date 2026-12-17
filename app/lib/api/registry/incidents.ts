import type { ApiEndpoint } from './index';

/**
 * Incidents (dashboard version C, step 3, task 8ba05a6f; spec ~/Documents/projects/dashboard-version-c/work/architecture.md 3.2
 * and 9.1). One incident per outage, with a timeline of what was tried and the client emails both ways. Reads: Mike's session,
 * the front-session lane, the bast lane. Writes: as each route says. Every other caller gets 404 not_found. Nothing here sends
 * mail: a note to the client is a draft in Mike's inbox, shown on the timeline.
 */

const incident = {
  id: 'uuid',
  site_id: 'uuid',
  domain: 'string',
  client_id: 'uuid|null',
  client_name: 'string|null',
  kind: 'site_down',
  title: 'string ("<domain> is down")',
  state: 'open|closed',
  started_at: 'ISO-8601',
  last_checked_at: 'ISO-8601|null',
  last_check_up: 'boolean|null',
  summary: 'string|null',
  thread_keys: ['thread:<account>:<thread id>'],
  closed_at: 'ISO-8601|null',
  close_reason: 'fixed|false_alarm|mike|watchdog_closed|null',
  created_by: 'watchdog|mail|bast|mike',
};

const event = {
  id: 'uuid',
  at: 'ISO-8601',
  kind: 'opened|check|tried|result|email_in|email_out|draft_note|task|closed|note',
  text: 'string (one plain line, never an address)',
  by: 'string (watchdog, bast, mike or a contact name)',
  ref: 'string',
  thread_key: 'string|null',
  url: 'string|null',
  task_id: 'uuid|null',
};

const full = {
  incident,
  events: [event],
  tasks: [{ id: 'uuid', title: 'string', status: 'string', assignee: 'string|null', url: '/tasks/<id>' }],
};

export const incidentEndpoints: ApiEndpoint[] = [
  {
    path: '/api/incidents',
    group: 'incidents',
    methods: [
      {
        method: 'GET',
        summary: 'The mail feed\'s list: open incidents and those closed in the last two days, each with whether its note to the client is drafted yet. Owner session, front session, bast lane.',
        auth: 'required',
        queryParams: [{ name: 'scope', type: 'string', required: true, description: 'feed' }],
        responseExample: { incidents: [{ ...incident, drafted: 'boolean' }] },
        responseNotes: '400 invalid without scope=feed. 404 not_found for any other caller.',
      },
    ],
  },
  {
    path: '/api/incidents/:id',
    group: 'incidents',
    methods: [
      {
        method: 'GET',
        summary: 'One incident, its timeline in time order and its tasks. A closed incident keeps every line. Owner session, front session, bast lane.',
        auth: 'required',
        responseExample: full,
      },
      {
        method: 'PATCH',
        summary: 'Close the incident. Its site down signals close; every open task inside it is tagged no-client-note, moved to done and given the comment "Closed with the incident." A task another run holds stays open with a line on the timeline. Owner session or bast lane (a worker sends its x-claim-token).',
        auth: 'required',
        bodySchema: [
          { name: 'state', type: 'string', required: true, description: 'closed' },
          { name: 'close_reason', type: 'string', required: true, description: 'fixed, false_alarm, mike, watchdog_closed' },
          { name: 'note', type: 'string', required: false, description: 'one line for the timeline, at most 500 characters, no address' },
        ],
        responseExample: { closed: 'boolean (false when it was closed already)', tasks_closed: ['uuid'], tasks_left: ['uuid'], ...full },
        responseNotes: 'The front session gets 403 owner_or_bast; any other caller 404 not_found.',
      },
    ],
  },
  {
    path: '/api/incidents/:id/events',
    group: 'incidents',
    methods: [
      {
        method: 'POST',
        summary: 'Add lines to the timeline: what was tried, checks, results, notes, client emails both ways (email_in, email_out) and the note drafted for Mike (draft_note). Idempotent on kind and ref. summary, checked_at and up update the incident\'s one line in place. The bast lane only.',
        auth: 'required',
        bodySchema: [
          { name: 'events', type: 'object', required: false, description: 'an array of up to 100 { kind: check|tried|result|note|email_in|email_out|draft_note, at: ISO-8601, text: at most 500, by: at most 40, ref: at most 300 (the check id, RFC message id or draft id), thread_key?, url? (https:// or /), task_id? }. No email address in text or by.' },
          { name: 'summary', type: 'string', required: false, description: 'the incident\'s current one line' },
          { name: 'checked_at', type: 'ISO-8601', required: false, description: 'the last check' },
          { name: 'up', type: 'boolean', required: false, description: 'what the last check found' },
        ],
        responseExample: { added: 'number (new lines; a repeat kind and ref adds none)' },
        responseNotes: '400 invalid for an address in a line or a bad thread key. 403 bast_only for the front session or Mike\'s session.',
      },
    ],
  },
  {
    path: '/api/incidents/:id/threads',
    group: 'incidents',
    methods: [
      {
        method: 'POST',
        summary: 'Join an email thread to the incident, so the mail feed puts its messages on the timeline. Idempotent. Owner session or bast lane.',
        auth: 'required',
        bodySchema: [{ name: 'thread_key', type: 'string', required: true, description: 'thread:<account>:<thread id>' }],
        responseExample: { thread_keys: ['string'] },
      },
    ],
  },
];
