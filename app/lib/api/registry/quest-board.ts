import type { ApiEndpoint } from './index';

/**
 * Quest Board (project ab249547; spec ~/Documents/projects/quest-board/architecture.md section 3). Mike's own board: his session,
 * the front-session lane key and the bast lane key only; every other caller gets 404 not_found. Every response is no-store.
 * The pool routes are task 792d7a14; the board routes are added by task 95cfe4ed.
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

export const questBoardEndpoints: ApiEndpoint[] = [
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
