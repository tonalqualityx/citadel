import type { ApiEndpoint } from './index';

/**
 * Project order check (project 66a6b50b; task 52884972; spec ~/Documents/projects/project-order-check/work/spec.md, sections 4 and 6). A row is
 * one task joining or leaving a project. The database trigger on tasks writes every row, whoever made the change; Citadel settles the ones that
 * are facts; the agent that made the change, or Dox, records the rest through POST /api/order-checks/result.
 */
export const ORDER_CHECK_ROW_EXAMPLE = {
  id: 'uuid',
  task_id: 'uuid',
  project_id: 'uuid',
  change: 'joined|left',
  how: 'created|moved_on|released|reopened|undeleted|moved_off|abandoned|deleted|triaged',
  state: 'owed|checked|void',
  owed_at: 'ISO-8601',
  dependents: 'uuid[] (left only: open tasks that waited on the card when it left)',
  blockers: 'uuid[] (left only: the card\'s blockers that still held it)',
  outcome: 'changed|no_change|setup|null',
  reason: 'string|null',
  edges_added: [{ blocker_id: 'uuid', blocked_id: 'uuid', why: 'string (optional)' }],
  edges_removed: [{ blocker_id: 'uuid', blocked_id: 'uuid', why: 'string (optional)' }],
  after: '{ [task id]: blocker id[] }|null (read after the edges were applied)',
  batch_id: 'uuid|null',
  checked_at: 'ISO-8601|null',
  checked_by_id: 'uuid|null (null when Citadel settled it)',
  checked_lane: 'string|null (citadel when Citadel settled it)',
};

const LANES_NOTE =
  'Dox lane: only with the x-dox-project header naming the project of every row, during a Dox pass on it (a write needs a live pass and a live project); else 403 order_check_wrong_project.';

export const orderCheckEndpoints: ApiEndpoint[] = [
  {
    path: '/api/order-checks',
    group: 'order-checks',
    methods: [
      {
        method: 'GET',
        summary: 'List order check rows, newest first, each with its card (read even when the card is deleted).',
        auth: 'required',
        roles: ['pm', 'admin'],
        queryParams: [
          { name: 'state', type: 'string', required: false, description: 'owed | checked | void' },
          { name: 'project_id', type: 'uuid', required: false, description: 'Rows of one project (required for the Dox lane)' },
          { name: 'task_id', type: 'uuid', required: false, description: 'Rows of one card' },
          { name: 'owed_before', type: 'ISO-8601', required: false, description: 'Rows owed before this time' },
          { name: 'page', type: 'number', required: false, description: 'Page, default 1' },
          { name: 'limit', type: 'number', required: false, description: 'Rows per page, default 50, max 200' },
        ],
        responseExample: {
          checks: [{ ...ORDER_CHECK_ROW_EXAMPLE, task: { id: 'uuid', title: 'string', status: 'string', project_id: 'uuid|null', tags: 'string[]', site_id: 'uuid|null', assignee_id: 'uuid|null', plan_item_ids: 'uuid[]', is_deleted: 'boolean' } }],
          total: 'number',
          page: 'number',
          limit: 'number',
        },
        responseNotes: `Lanes bast, dox, front-session and bast-chat; a pm or admin session. ${LANES_NOTE}`,
      },
      {
        method: 'POST',
        summary: 'Add an owed row Citadel did not record (the gap check\'s repair). The card may be deleted; a left row gets the dependents and blockers the card holds now.',
        auth: 'required',
        roles: ['pm', 'admin'],
        bodySchema: [
          { name: 'task_id', type: 'uuid', required: true, description: 'The card that joined or left' },
          { name: 'project_id', type: 'uuid', required: true, description: 'The project it joined or left' },
          { name: 'change', type: 'string', required: true, description: 'joined | left' },
          { name: 'how', type: 'string', required: true, description: 'Lower case and underscores, 20 characters at most (created, moved_on, moved_off, abandoned, deleted, ...)' },
          { name: 'reason', type: 'string', required: true, description: '10 to 600 characters' },
        ],
        responseExample: ORDER_CHECK_ROW_EXAMPLE,
        responseNotes: `201 the new owed row; 409 order_check_owed when one is already owed for that card, project and change; 404 when the card or project does not exist. Lanes bast and dox. ${LANES_NOTE}`,
      },
    ],
  },
  {
    path: '/api/order-checks/result',
    group: 'order-checks',
    methods: [
      {
        method: 'POST',
        summary: 'Record one check of a project\'s order: the owed rows it answers, the edges it adds and removes, and the reason shown on the card. One transaction.',
        auth: 'required',
        roles: ['pm', 'admin'],
        bodySchema: [
          { name: 'check_ids', type: 'string[]', required: true, description: 'Owed rows of ONE project (1 to 200)' },
          { name: 'edges_add', type: 'object', required: false, description: '[{blocker_id, blocked_id, why?}]: blocked_id waits on blocker_id from now on' },
          { name: 'edges_remove', type: 'object', required: false, description: '[{blocker_id, blocked_id, why?}]: blocked_id stops waiting on blocker_id (a deleted card that left in this check may be named)' },
          { name: 'reason', type: 'string', required: true, description: '10 to 600 characters: what now waits on what and why, or why nothing changes' },
        ],
        responseExample: { batch_id: 'uuid', checks: [ORDER_CHECK_ROW_EXAMPLE] },
        responseNotes: `Edges go through the dependencies route's own code: a new unfinished blocker blocks the waiting task, removing the last one releases it. 409 order_check_settled (rows not owed); 400 order_check_mixed_projects, order_check_bad_edge (names the edge: a task off the project, deleted, an edge that exists already or not at all, one that touches no card in the check, a repeat), order_check_cycle. outcome is changed when any edge moved, else no_change. No comment is posted. Lanes bast, dox, front-session and bast-chat. ${LANES_NOTE}`,
      },
    ],
  },
  {
    path: '/api/projects/:id/order-checks/setup',
    group: 'order-checks',
    methods: [
      {
        method: 'POST',
        summary: 'Settle the order checks of the tasks a project was set up with: every owed joined row becomes checked, outcome setup.',
        auth: 'required',
        roles: ['pm', 'admin'],
        bodySchema: [{ name: 'reason', type: 'string', required: true, description: '10 to 600 characters' }],
        responseExample: { settled: 'number' },
        responseNotes: `409 order_check_not_setup once a card other than the setup card (tags from-triage or kickoff) is in progress, in review or done. Left rows are never settled this way. Lanes dox, front-session and bast. ${LANES_NOTE}`,
      },
    ],
  },
];
