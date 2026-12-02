import type { ApiEndpoint } from './index';

/**
 * Content pipeline feed (task c68ba92d; spec implementation/plans/content-pipeline-screen.md, section 6). Every piece in
 * production, whatever its source, as one ContentPieceView. Read only for people; the machine pipelines report through the
 * intake on lane content-feed.
 */

const pieceView = {
  ref: 'string (troubador:article:<uuid> | troubador:run:<uuid> | chain:<pipeline>:<YYYY-MM> | reported:<pipeline>:<piece>)',
  pipeline: 'string (registry key: troubador | knt | indelible-daily | indelible-monthly)',
  pipeline_label: 'string',
  source: 'troubador|task_chain|reported',
  client: { id: 'uuid', name: 'string' },
  publication: 'string (site name for Troubador, the pipeline label otherwise)',
  site_id: 'uuid|null',
  content_type: 'article|news_briefing|monthly_post',
  title: 'string',
  stage: { key: 'string', label: 'string (the pipeline\'s own word)', phase: 'planning|research|drafting|review|approved|scheduled|publishing|published', index: 'number' },
  holder: { kind: 'system|person|clock', name: 'string', user_id: 'uuid|null', approver: 'string|null (review stages only)' },
  stage_started_at: 'ISO-8601',
  due_at: 'ISO-8601|null (clock stages)',
  limit_minutes: 'number|null (null = never stalls)',
  stalled: { since: 'ISO-8601', for_minutes: 'number', kind: 'system|person', reason: 'string' },
  fault: 'null (filled by the fault sweep, task 536b99b3)',
  links: { open: 'string (the existing record; never an action)', live: 'string|null' },
  updated_at: 'ISO-8601',
};

export const contentPipelineEndpoints: ApiEndpoint[] = [
  {
    path: '/api/content-pipeline/report',
    group: 'content-pipeline',
    methods: [
      {
        method: 'POST',
        summary: 'A machine pipeline reports one piece: its stage, a fault or an end. Upsert on (pipeline, piece).',
        auth: 'required',
        roles: ['pm', 'admin'],
        bodySchema: [
          { name: 'pipeline', type: 'string', required: true, description: 'A registry key whose source is reported (knt, indelible-daily); else 400 unknown_pipeline' },
          { name: 'piece', type: 'string', required: true, description: '^[a-z0-9][a-z0-9._:-]{0,199}$ (slug or run-<YYYY-MM-DD>)' },
          { name: 'title', type: 'string', required: false, description: 'Required when the piece is new; else 400 title_required' },
          { name: 'stage', type: 'string', required: false, description: 'A registry stage key (else 400 unknown_stage). Required unless fault or end is sent' },
          { name: 'at', type: 'ISO-8601', required: false, description: 'Default now; more than 5 minutes ahead is 400 bad_time. Older than the current stage start changes nothing' },
          { name: 'run', type: 'string', required: false, description: 'Groups one run\'s pieces (KNT: the date)' },
          { name: 'fault', type: 'string', required: false, description: 'A reported failure, 500 characters at most; the stage stays, the piece reads stalled' },
          { name: 'end', type: 'string', required: false, description: 'no_news | replaced | not_published | dropped: takes the piece off the board' },
          { name: 'replaces', type: 'string', required: false, description: 'Ends that piece of the same pipeline with end_reason replaced (not found is fine)' },
          { name: 'published_url', type: 'string', required: false, description: 'http or https' },
          { name: 'detail', type: 'object', required: false, description: 'Small extras, 4 KB of JSON at most' },
        ],
        responseExample: { piece: pieceView, changed: 'boolean' },
        responseNotes: 'Lane content-feed (Bast user, always enforced) holds only this route; a pm/admin session may call it for tests and a hand fix. Unknown keys are refused with 400 unknown_fields. A stage move clears the fault and writes one event; a terminal stage sets published_at and keeps the piece on the board 7 days. No activity log, no notification, no Slack.',
      },
    ],
  },
  {
    path: '/api/content-pipeline/pieces',
    group: 'content-pipeline',
    methods: [
      {
        method: 'GET',
        summary: 'Every content piece in production with its stage, who holds it and its stalled mark.',
        auth: 'required',
        roles: ['pm', 'admin'],
        queryParams: [
          { name: 'pipeline', type: 'string', required: false, description: 'A registry key' },
          { name: 'client_id', type: 'uuid', required: false, description: 'The Citadel client' },
          { name: 'type', type: 'string', required: false, description: 'article | news_briefing | monthly_post' },
          { name: 'stage', type: 'string', required: false, description: 'A phase, or <pipeline>:<stage key>' },
          { name: 'holder', type: 'string', required: false, description: 'system (machine and clock stages), or a user id' },
          { name: 'stalled', type: 'string', required: false, description: '1 = stalled pieces only' },
        ],
        responseExample: {
          generated_at: 'ISO-8601',
          pieces: [pieceView],
          pipelines: [{ key: 'string', label: 'string', content_type: 'string', auto_publishes: 'boolean', has_review: 'boolean', stages: [{ key: 'string', label: 'string', phase: 'string', review: '{ approver }|null' }] }],
          facets: { clients: [{ id: 'uuid', name: 'string', count: 'number' }], holders: [{ kind: 'system|person|clock', name: 'string', user_id: 'uuid|null', count: 'number' }] },
          counts: { total: 'number', stalled: 'number', stalled_system: 'number', stalled_person: 'number' },
        },
        responseNotes: 'Sorted stalled first (longest first), then stage order, then time in stage. Facets and counts are over the unfiltered board. Troubador pieces are read live from troubador_articles and troubador_runs; the monthly rules post from its monthly-rules:<YYYY-MM> cards; KNT and Indelible daily from what they reported. Stall rule: a reported fault; a system or person stage past its limit (a live worker lease suspends it); a clock stage past its due time by more than its limit. No cache.',
      },
    ],
  },
];
