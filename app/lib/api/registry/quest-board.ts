import type { ApiEndpoint } from './index';

/**
 * Quest Board (project ab249547; spec ~/Documents/projects/quest-board/architecture.md section 3). Mike's own board: his session,
 * the front-session lane key and the bast lane key only; every other caller gets 404 not_found. Every response is no-store.
 * The pool routes are task 792d7a14; the board routes are task 95cfe4ed.
 */

const flourishEntry = {
  id: 'uuid',
  kind: 'finisher|celebration',
  scope: 'card|board_cleared (finishers are always card)',
  text: 'string (celebration line, or the finisher stamp text; may be empty for a mark alone)',
  character: 'string|null',
  art: {
    mark: 'x|claws|slash|cross_slash|burst|shuriken|sai_cross|boom|beam|fist|null',
    stamp: { text: 'string (<= 24)', angle_deg: 'number (-35 to 35)', color: 'red|gold|ink|blue|green|purple|orange', font: 'impact|comic|brush' },
    mark_color: 'red|gold|ink|blue|green|purple|orange (optional, default red)',
  },
  weight: 'number (1 to 5)',
  active: 'boolean',
  source: 'seed|weekly|bast|mike',
  added_by_user_id: 'uuid|null',
  added_by_lane: 'string|null',
  content_hash: 'string (sha256 hex of kind|scope|text|character|mark, normalized)',
  created_at: 'ISO-8601',
  updated_at: 'ISO-8601',
};

const card = {
  id: 'uuid (board item id)',
  ref_key: 'string (task:<uuid> | question:<uuid> | note:<uuid> | a home item key such as thread:<account>:<id> or site:<uuid>)',
  slot: 'emergency|open|later|finished',
  state: 'open|not_today|finished',
  title: 'string (never empty; never restates the client, project or site)',
  reason: 'string|null (Bast\'s why-now line, no lead-in)',
  ask_kind: 'decide|answer|review|send|do|read',
  minutes: 'number (size_minutes ?? task estimate ?? the nightly guess ?? 15)',
  size_words: 'string ("About 15 minutes")',
  client: { id: 'uuid', name: 'string' },
  project: { id: 'uuid', name: 'string' },
  site: { id: 'uuid', name: 'string', url: 'string|null' },
  picture: { kind: 'site_logo|client_logo|site_thumbnail|icon', url: 'string|null', url_dark: 'string|null', icon: 'string|null (lucide name)', tint: 'string (CSS variable name)', alt: 'string' },
  // Derived first (the card, then its email thread and the card carrying it, the site, the preview, the project), then the writer's (task c7bf76df).
  links: [{ label: 'string', href: 'string' }],
  actions: [{ id: 'string (handled|not_emergency|answer|talk|accept|reject|send|send_short|open|done|not_today|tomorrow|reopen)', label: 'string', option_id: 'string (optional)', recommended: 'boolean (optional, the recommended answer)', href: 'string (optional)', needs_text: 'boolean (optional)' }],
  emergency: { at: 'ISO-8601', by: 'bast|mike|rule' },
  talk_requested: 'boolean',
  send: { item_key: 'string', draft_id: 'string|null', short_draft_id: 'string|null' },
  due: 'YYYY-MM-DD|null',
  finished: { at: 'ISO-8601', outcome: 'string', finisher_id: 'uuid|null' },
  group: 'now|today|quick|new|null (the morning run group that placed it; priority-rework spec 3.3)',
  unit_key: 'string|null (the run unit it stands for)',
  source: { task_id: 'uuid|null', question_id: 'uuid|null', question_version: 'string|null (send back as version with an answer)', question_project_id: 'uuid|null (a project question: answer at /api/projects/:id/questions/:qid/answer)', task_status: 'string|null', review_of_task_id: 'uuid|null' },
  question: '{ state, what_it_is: string|null, options: [{ id, label, consequence: string|null, recommended: boolean }], recommend_why: string|null }|null (question cards only)',
  email: '{ from, subject, messages: [{ from, gist: string|null, received_at }], bast_read: string|null, suggested_answer: string|null, draft_text: string|null }|null (email cards only)',
};

const board = {
  date: 'YYYY-MM-DD (owner\'s zone)',
  timezone: 'string',
  version: 'number',
  set_at: 'ISO-8601|null',
  carried_from: 'YYYY-MM-DD|null',
  cleared_at: 'ISO-8601|null',
  items: [card],
  counts: { open: 'number (open cards, emergencies included)', finished: 'number', not_today: 'number', emergencies: 'number' },
  battle: { free_minutes: 'number|null', goal_minutes: 'number', done_minutes: 'number', open_minutes: 'number', won: 'boolean' },
  sections: [{ key: 'now|new|today|quick|other', label: 'string', item_ids: ['uuid'] }],
  closing: 'string|null (from the morning run counts; null with no run)',
};

const setItemFields = [
  { name: 'ref', type: 'string', required: true, description: 'task:<uuid> | question:<uuid> | note:<uuid> | a home item key (lowercase uuids, at most 300 characters). A task or question that does not exist is 422 bad_ref' },
  { name: 'label', type: 'string', required: false, description: '<= 300; else the task title or question text' },
  { name: 'reason', type: 'string', required: false, description: '<= 300, no lead-in; naming the client, project or site the card shows is 422 restates_card' },
  { name: 'ask_kind', type: 'string', required: false, description: 'decide | answer | review | send | do | read (default do)' },
  { name: 'size_minutes', type: 'number', required: false, description: '1 to 480' },
  { name: 'emergency', type: 'boolean', required: false, description: 'true flags it (when never flagged); false changes nothing' },
  { name: 'client_id', type: 'string', required: false, description: 'uuid; snapshot for refs that are not a task or question' },
  { name: 'project_id', type: 'string', required: false, description: 'uuid; same rule' },
  { name: 'site_id', type: 'string', required: false, description: 'uuid; same rule (a site:<uuid> ref fills it by itself)' },
  { name: 'links', type: 'object', required: false, description: 'at most 6 of { label, href }; href is https:// or an in-app path starting with /' },
  { name: 'review_of_task_id', type: 'string', required: false, description: 'uuid; for a review card, the work card the review is of' },
] as const;

export const questBoardBoardEndpoints: ApiEndpoint[] = [
  {
    path: '/api/quest-board',
    group: 'quest-board',
    methods: [
      {
        method: 'GET',
        summary: 'Mike\'s board for today, in display order: emergencies, open by Bast\'s order, Not today, finished. Makes today\'s board when missing (carrying over yesterday\'s open cards), adds rule emergencies (an open site incident, a security or site down task of his) and marks cards whose work finished elsewhere. Owner session, front session, bast lane.',
        auth: 'required',
        queryParams: [
          { name: 'since_version', type: 'number', required: false, description: 'When equal to today\'s version the answer is { unchanged: true, version, date } and nothing else' },
          { name: 'since_date', type: 'string', required: false, description: 'YYYY-MM-DD of the board the screen holds; another day is never unchanged (versions restart each day)' },
        ],
        responseExample: board,
        responseNotes: 'The screen polls every 20 seconds and on focus. 404 not_found for any other caller. No-store.',
      },
    ],
  },
  {
    path: '/api/quest-board/today',
    group: 'quest-board',
    methods: [
      {
        method: 'PUT',
        summary: 'Set the whole list the front session showed Mike, in the same order. A card Mike changed after based_on_version keeps his state; open cards left out are dropped (recorded, never deleted); rule emergencies and finished cards stay; a finished card is never reopened. Front session, bast lane, owner session.',
        auth: 'required',
        bodySchema: [
          { name: 'based_on_version', type: 'number', required: false, description: 'The version the writer last read; omit on a fresh check-in (the list wins)' },
          { name: 'items', type: 'object', required: true, description: '0 to 60 QuestSetItem (fields below); more is 422 too_many; a ref listed twice is 400 invalid' },
          ...setItemFields,
        ],
        responseExample: board,
        responseNotes: 'Answers the whole board. Bumps the version once; one set history row with the order before and after.',
      },
    ],
  },
  {
    path: '/api/quest-board/items',
    group: 'quest-board',
    methods: [
      {
        method: 'POST',
        summary: 'Add one card to today\'s board, at position among the open cards (default the end). A card already there is moved, and put back on if it was dropped or moved to tomorrow (never if finished). Front session, bast lane, owner session.',
        auth: 'required',
        bodySchema: [
          ...setItemFields,
          { name: 'position', type: 'number', required: false, description: '0 based among the open cards' },
          { name: 'group_key', type: 'string', required: false, description: 'only new: an at-once addition (priority-rework spec 10.3)' },
          { name: 'unit_key', type: 'string', required: false, description: 'the priority run unit the card stands for' },
        ],
        responseExample: board,
        responseNotes: '201 with the whole board.',
      },
    ],
  },
  {
    path: '/api/quest-board/reorder',
    group: 'quest-board',
    methods: [
      {
        method: 'POST',
        summary: 'The open cards in their new order. Cards left out keep their order after the named ones. Front session, bast lane, owner session.',
        auth: 'required',
        bodySchema: [
          { name: 'ids', type: 'object', required: false, description: 'board item ids, in order (send ids or refs)' },
          { name: 'refs', type: 'object', required: false, description: 'refs, in order' },
        ],
        responseExample: board,
        responseNotes: 'A name not on today\'s board is 422 bad_ref; a named card that is not open is ignored.',
      },
    ],
  },
  {
    path: '/api/quest-board/items/:id',
    group: 'quest-board',
    methods: [
      {
        method: 'PATCH',
        summary: 'Edit what the writer said about a card on today\'s board: label, reason, ask_kind, size_minutes, snapshot ids (refs that are not a task or question), links, review_of_task_id. Null clears an optional field. Front session, bast lane, owner session.',
        auth: 'required',
        bodySchema: setItemFields.filter((f) => f.name !== 'ref' && f.name !== 'emergency').map((f) => ({ ...f, required: false })),
        responseExample: board,
        responseNotes: 'One edit history row. 404 not_found for a card not on today\'s board.',
      },
    ],
  },
  {
    path: '/api/quest-board/items/:id/act',
    group: 'quest-board',
    methods: [
      {
        method: 'POST',
        summary: 'Board state only; the work itself goes to its own endpoint first. finish (open or not_today, or a card its source finished a moment before; outcome done|accepted|rejected|answered|sent|handled), reopen (a card Mike finished in the last ten minutes), not_today (open; counts up), tomorrow, drop, handled and not_emergency (an open emergency), flag_emergency, talk (holds a question card\'s question for a chat), talked (clears the talk request on every board the ref sits on). Mike\'s session takes every action; a lane key only drop, talked and flag_emergency.',
        auth: 'required',
        bodySchema: [
          { name: 'action', type: 'string', required: true, description: 'finish | reopen | not_today | tomorrow | drop | handled | not_emergency | flag_emergency | talk | talked' },
          { name: 'outcome', type: 'string', required: false, description: 'finish only (default done)' },
          { name: 'finisher_id', type: 'string', required: false, description: 'uuid of the pool finisher shown' },
          { name: 'celebration_id', type: 'string', required: false, description: 'uuid of the pool celebration fired' },
        ],
        responseExample: { board, item_id: 'uuid', item_state: 'open|not_today|tomorrow|finished|dropped', board_cleared: 'boolean (true only on the action that first finished every card today)' },
        responseNotes: '409 not_open for an action the card\'s state does not allow, 409 cannot_reopen, 403 not_allowed for a lane key taking one of Mike\'s actions, 404 not_found for a card not on today\'s board (talked accepts an earlier day).',
      },
    ],
  },
  {
    path: '/api/quest-board/skips',
    group: 'quest-board',
    methods: [
      {
        method: 'GET',
        summary: 'What Mike skipped (Not today, Tomorrow, drop, Talk it through) in the last days, newest first, plus every card still waiting for a talk. The next check-in reads it before it composes the list. Front session, bast lane, owner session.',
        auth: 'required',
        queryParams: [{ name: 'days', type: 'number', required: false, description: '1 to 14, default 7' }],
        responseExample: { items: [{ ref_key: 'string', title: 'string', date: 'YYYY-MM-DD', action: 'not_today|tomorrow|drop|talk', actor: 'mike|bast', at: 'ISO-8601', not_today_count: 'number', still_on_board: 'boolean' }] },
        responseNotes: 'Only Mike\'s own taps are listed; Bast\'s drops by a set are in the set history row.',
      },
    ],
  },
  {
    path: '/api/quest-board/summary',
    group: 'quest-board',
    methods: [
      {
        method: 'GET',
        summary: 'The tile numbers, today\'s calendar with meeting links and Mike\'s free minutes today, in one read-only call. Each part is null on its own failure. Owner session, front session, bast lane.',
        auth: 'required',
        responseExample: {
          date: 'YYYY-MM-DD',
          money: { total_owed: 'number', count: 'number', oldest_due: 'YYYY-MM-DD|null', oldest_days: 'number|null', href: '/billing' },
          pipeline: { open_count: 'number', open_value: 'number|null', by_status: { lead: 'number', meeting: 'number', proposal: 'number', contract: 'number' }, href: '/deals' },
          projects: { ready: 'number', in_progress: 'number', review: 'number', queue: 'number', suspended: 'number', href: '/projects' },
          triage: { count: 'number', href: '/dashboard?view=home&tile=triage' },
          content: { stalled: 'number', href: '/content?stalled=1' },
          calendar: [{ id: 'string', title: 'string', starts_at: 'ISO-8601', ends_at: 'ISO-8601', all_day: 'boolean', meet_url: 'string|null', location: 'string|null' }],
          free_minutes: 'number|null (10:00 to 17:00 New York, less 30 minutes after each meeting)',
        },
        responseNotes: 'Money is the home first list\'s money to collect; Triage is the same count as the home Triage tab.',
      },
    ],
  },
];

export const questBoardEndpoints: ApiEndpoint[] = [
  ...questBoardBoardEndpoints,
  {
    path: '/api/quest-board/pool',
    group: 'quest-board',
    methods: [
      {
        method: 'GET',
        summary: 'The finishers and celebrations pool the Quest Board draws from (art is null on celebrations). Owner session, front session, bast lane.',
        auth: 'required',
        queryParams: [
          { name: 'kind', type: 'string', required: false, description: 'finisher | celebration' },
          { name: 'scope', type: 'string', required: false, description: 'card | board_cleared' },
          { name: 'include_inactive', type: 'boolean', required: false, description: 'Include switched-off entries (default false)' },
        ],
        responseExample: { entries: [flourishEntry] },
        responseNotes: 'Ordered oldest first. 404 not_found for any caller but Mike\'s session and the Bast lanes.',
      },
      {
        method: 'POST',
        summary: 'Add finishers or celebrations with no deploy. Repeats (same content_hash) and invalid entries are skipped with a reason, not refused. Owner session, bast lane.',
        auth: 'required',
        bodySchema: [
          { name: 'entries', type: 'object', required: true, description: '1 to 100 of { kind, scope, text (<= 200, plain text: no < >, web address or control character), character?, art? (finishers only, required for them), weight? (1 to 5), source (seed|weekly|bast|mike; mike only from Mike\'s session) }' },
        ],
        responseExample: { added: [flourishEntry], skipped: [{ text: 'string', reason: 'repeat|invalid', detail: 'string (invalid only)' }] },
        responseNotes: '201. A new mark shape needs a code change; everything else is a row.',
      },
    ],
  },
  {
    path: '/api/quest-board/pool/pick',
    group: 'quest-board',
    methods: [
      {
        method: 'POST',
        summary: 'Pick at random. finish: always one finisher (weighted, skipping the 5 most recently picked when more than 10 are active) and a card celebration about one time in three. board_cleared: no finisher, always one board_cleared celebration. Owner session only.',
        auth: 'required',
        bodySchema: [
          { name: 'event', type: 'string', required: true, description: 'finish | board_cleared' },
          { name: 'item_id', type: 'string', required: false, description: 'The board item finished (not stored by this route)' },
        ],
        responseExample: { finisher: flourishEntry, celebration: flourishEntry },
        responseNotes: 'Either may be null (an empty pool, or no celebration this time). Bumps times_picked and last_picked_at of what it returns.',
      },
    ],
  },
  {
    path: '/api/quest-board/pool/:id',
    group: 'quest-board',
    methods: [
      {
        method: 'PATCH',
        summary: 'Switch an entry off or on, or change its weight. Entries are never deleted. Owner session, bast lane.',
        auth: 'required',
        bodySchema: [
          { name: 'active', type: 'boolean', required: false, description: 'false hides it from picks' },
          { name: 'weight', type: 'number', required: false, description: '1 to 5' },
        ],
        responseExample: { entry: flourishEntry },
        responseNotes: 'At least one field. 404 not_found for an unknown id.',
      },
    ],
  },
];
