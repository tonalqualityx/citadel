import type { ApiEndpoint } from './index';

// Clarity Phase 1 — arcs, ideas, session-tasks, waiting-on-me. Schema + API only in this
// phase: sessions can declare meaning, DO-work parked on Mike becomes a real Task tied
// back to its session, related tasks group into lightweight "arcs", ideas have a
// first-class home, and one endpoint merges everything waiting on Mike. Producers
// (hooks/heartbeat) and the Oracle UI are Phase 2/3.
export const clarityEndpoints: ApiEndpoint[] = [
  {
    path: '/api/arcs',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary: 'List arcs (lightweight micro-project groupings) with derived status and task counts.',
        auth: 'required',
        queryParams: [
          { name: 'status', type: 'string', required: false, description: 'Filter on the DERIVED status: empty | open | complete (never stored — see lib/arc-status.ts)' },
          { name: 'client_id', type: 'uuid', required: false, description: 'Filter by attached client' },
          { name: 'project_id', type: 'uuid', required: false, description: 'Filter by attached project (commission)' },
        ],
        responseExample: {
          arcs: [
            {
              id: 'uuid',
              name: 'string',
              description: 'string|null',
              status: 'empty|open|complete',
              client_id: 'uuid|null',
              client: { id: 'uuid', name: 'string' },
              project_id: 'uuid|null',
              project: { id: 'uuid', name: 'string', status: 'string' },
              origin_session_external_id: 'string|null',
              closed_at: 'ISO-8601|null',
              snoozed_until: 'ISO-8601|null',
              estimate_override_minutes: 'number|null',
              task_count: 'number',
              created_at: 'ISO-8601',
              updated_at: 'ISO-8601',
            },
          ],
          total: 'number',
        },
      },
      {
        method: 'POST',
        summary: 'Create an arc.',
        auth: 'required',
        bodySchema: [
          { name: 'name', type: 'string', required: true, description: 'Max 300 chars' },
          { name: 'description', type: 'string', required: false, description: '' },
          { name: 'client_id', type: 'uuid', required: false, description: '"Attach arc to a commission" — tasks never re-parent through it' },
          { name: 'project_id', type: 'uuid', required: false, description: '' },
        ],
      },
    ],
  },
  {
    path: '/api/arcs/{id}',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary:
          'Arc detail with its tasks and derived status. Clarity Phase 4c adds the arc board ' +
          'header enrichment: `sessions[]` (the arc\'s linked session(s), from ' +
          'origin_session_external_id + any arc_id-linked OracleSession rows, merged/deduped) ' +
          'and `estimated_minutes_total` (sum of the arc\'s OPEN tasks\' estimated_minutes; ' +
          'each task in `tasks[]` also carries its own `estimated_minutes`). Clarity Phase 7 ' +
          '(Seeing Stone Reckoning P1) adds the sales-pipeline link `accord`/`accord_id` ' +
          '(status + lead contact fields — the accord\'s 7-stage status is never the primary ' +
          'signal, just enough here for a caller that wants it), `email_asks[]` (emails ' +
          'attached directly to this arc), and `today_picks[]` (picks referencing this arc).',
        auth: 'required',
        responseExample: {
          id: 'uuid',
          name: 'string',
          status: 'empty|open|complete',
          estimate_override_minutes: 'number|null',
          estimated_minutes_total: 'number',
          next_touch: 'ISO-8601|null',
          cover_url: 'string|null',
          accord_id: 'uuid|null',
          accord: { id: 'uuid', name: 'string', status: 'lead|meeting|proposal|contract|signed|active|lost', lead_name: 'string|null', lead_business_name: 'string|null', lead_email: 'string|null', lead_phone: 'string|null' },
          sessions: [
            {
              id: 'uuid',
              external_id: 'string',
              title: 'string|null',
              status: 'running|waiting|idle|ended|stale',
              remote_url: 'string|null',
              needs_attention: 'boolean',
              last_event_at: 'ISO-8601|null',
            },
          ],
          tasks: [{ id: 'uuid', title: 'string', status: 'string', estimated_minutes: 'number|null' }],
          email_asks: [{ id: 'uuid', subject: 'string', from_email: 'string', from_name: 'string|null', gist: 'string|null', deep_link: 'string', received_at: 'ISO-8601' }],
          today_picks: [{ id: 'uuid', date: 'ISO-8601', item_type: 'arc|task|session|lead|note', label: 'string|null', sort: 'number', started_at: 'ISO-8601|null', completed_at: 'ISO-8601|null', calendar_event_id: 'string|null' }],
        },
      },
      {
        method: 'PATCH',
        summary: 'Update an arc. Setting closed_at is the "close thread" action; passing closed_at: null reopens it; omitting it leaves it untouched.',
        auth: 'required',
        responseNotes:
          'Clarity Phase 7 — the completion-nudge hook: when this PATCH is the arc\'s ' +
          'CLOSING transition (closed_at newly set — was null before) and the arc has an ' +
          'attached email (email_asks[0], newest first), the response ALSO includes ' +
          '`completion_nudge: { thread_id, subject, from_email }` (omitted otherwise). ' +
          'Draft-only forever (SOUL law) — the UI wires the accept/draft flow in Phase 2.',
        bodySchema: [
          { name: 'name', type: 'string', required: false, description: '' },
          { name: 'description', type: 'string', required: false, description: '' },
          { name: 'client_id', type: 'uuid', required: false, description: '' },
          { name: 'project_id', type: 'uuid', required: false, description: '' },
          { name: 'closed_at', type: 'ISO-8601', required: false, description: 'Set to close the thread; null to reopen; absent to leave untouched' },
          { name: 'snoozed_until', type: 'ISO-8601', required: false, description: 'Clarity Phase 5 — the Soothsayer\'s snooze action. Set to hide the arc from default surfaces (Today\'s no-day-assigned guarantee, Soothsayer\'s unplanned section) until the date passes; null un-snoozes; absent leaves untouched' },
          { name: 'estimate_override_minutes', type: 'number', required: false, description: 'Clarity Phase 4c — arc board header time estimate override. Set to hand-pick a total that overrides the computed sum of open tasks\' estimated_minutes ("~2h (set by hand)"); null clears the override; absent leaves untouched' },
          { name: 'next_touch', type: 'ISO-8601', required: false, description: 'Clarity Phase 7 — the anti-drop-net "act by" date (distinct from snoozed_until\'s "hide until"). null clears it; absent leaves untouched.' },
          { name: 'accord_id', type: 'uuid', required: false, description: 'Clarity Phase 7 — the sales-pipeline link (404 if the accord does not exist). One accord hosts many arcs over its life. null detaches; absent leaves untouched.' },
          { name: 'cover_url', type: 'string', required: false, description: 'Clarity Phase 7 — the arc board card\'s cover image. null clears it; absent leaves untouched.' },
        ],
      },
    ],
  },
  {
    path: '/api/arcs/{id}/context',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary:
          'Clarity Phase 7 (Seeing Stone Reckoning P1) — the session-briefing endpoint. A ' +
          'Claude Code session declaring this arc at birth (or any existing session ' +
          'orienting itself) reads this ONE call for everything the arc touches. ' +
          'Read-only, additive, same auth gate as the rest of the arcs surface.',
        auth: 'required',
        responseNotes:
          '`accord.other_arcs` is the "relevant details from earlier rounds" hook — every ' +
          'other arc on the SAME accord (report round -> proposal round -> negotiation round ' +
          '-> kickoff round, etc.), with name + closed_at only. `tasks.open` is the arc\'s ' +
          'non-done/abandoned tasks (priority then due_date order); `tasks.recent` is its ' +
          'last 10 done/abandoned tasks (updated_at desc) — context on what\'s already ' +
          'resolved. `sessions[]` merges origin_session_external_id with any arc_id-linked ' +
          'OracleSession rows, same convention as the arc board\'s own session panel. ' +
          '`activity` is a recent-activity timestamp summary (last task update, last email ' +
          'received, last session activity, the arc\'s own updated_at) — all null when there ' +
          'is nothing of that kind yet.',
        responseExample: {
          arc: { id: 'uuid', name: 'string', description: 'string|null', status: 'empty|open|complete', next_touch: 'ISO-8601|null', snoozed_until: 'ISO-8601|null', closed_at: 'ISO-8601|null', cover_url: 'string|null', created_at: 'ISO-8601', updated_at: 'ISO-8601' },
          client: { id: 'uuid', name: 'string' },
          project: { id: 'uuid', name: 'string', status: 'string' },
          accord: {
            id: 'uuid', name: 'string', status: 'lead|meeting|proposal|contract|signed|active|lost',
            lead_name: 'string|null', lead_business_name: 'string|null', lead_email: 'string|null', lead_phone: 'string|null',
            other_arcs: [{ id: 'uuid', name: 'string', closed_at: 'ISO-8601|null' }],
          },
          tasks: {
            open: [{ id: 'uuid', title: 'string', status: 'string', priority: 'number', due_date: 'ISO-8601|null' }],
            recent: [{ id: 'uuid', title: 'string', status: 'string', priority: 'number', due_date: 'ISO-8601|null' }],
          },
          emails: [{ id: 'uuid', subject: 'string', gist: 'string|null', deep_link: 'string', received_at: 'ISO-8601' }],
          sessions: [{ external_id: 'string', title: 'string|null', status: 'string', goal: 'string|null', waiting_on: 'string|null' }],
          next_touch: 'ISO-8601|null',
          activity: {
            last_task_activity_at: 'ISO-8601|null',
            last_email_received_at: 'ISO-8601|null',
            last_session_activity_at: 'ISO-8601|null',
            arc_updated_at: 'ISO-8601',
          },
        },
      },
    ],
  },
  {
    path: '/api/ideas',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary: 'List ideas (a first-class home for ideas surfaced during a session, by Oracle, or via email).',
        auth: 'required',
        queryParams: [
          { name: 'status', type: 'string', required: false, description: 'open|kept|promoted|discarded — defaults to open' },
        ],
        responseExample: {
          ideas: [
            {
              id: 'uuid',
              text: 'string',
              source: 'session|oracle|email',
              source_ref: 'string|null',
              status: 'open|kept|promoted|discarded',
              promoted_task_id: 'uuid|null',
              promoted_task: { id: 'uuid', title: 'string' },
              created_by_id: 'uuid|null',
              created_at: 'ISO-8601',
              updated_at: 'ISO-8601',
            },
          ],
          total: 'number',
        },
      },
      {
        method: 'POST',
        summary: 'Create an idea.',
        auth: 'required',
        bodySchema: [
          { name: 'text', type: 'string', required: true, description: '' },
          { name: 'source', type: 'string', required: true, description: 'session|oracle|email' },
          { name: 'source_ref', type: 'string', required: false, description: 'session external_id / email message id / etc.' },
          { name: 'created_by_id', type: 'uuid', required: false, description: '' },
        ],
      },
    ],
  },
  {
    path: '/api/ideas/{id}',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary: 'Idea detail.',
        auth: 'required',
      },
      {
        method: 'PATCH',
        summary: 'Update an idea — change status, edit text, or promote it to an existing task.',
        auth: 'required',
        bodySchema: [
          { name: 'status', type: 'string', required: false, description: 'open|kept|promoted|discarded' },
          { name: 'text', type: 'string', required: false, description: '' },
          { name: 'promoted_task_id', type: 'uuid', required: false, description: 'Must reference an existing task (404 if not)' },
        ],
      },
    ],
  },
  {
    path: '/api/session-tasks',
    group: 'clarity',
    methods: [
      {
        method: 'POST',
        summary: 'The quest-from-session endpoint: a Claude Code session parks a real Task on Mike, tied back to the session that spawned it. Same Bearer-auth util as the rest of the API (cookie session OR API key) — no bot-only restriction.',
        auth: 'required',
        responseNotes:
          'Dedup: if an existing task has source=session, the same session_external_id, status ' +
          'in (not_started, in_progress), and a case/whitespace-insensitive title match, this ' +
          'UPDATEs that task\'s description/updated_at and returns it with deduped: true — never ' +
          'creates a duplicate. Arc resolution: arc_id used as-is (404 if missing); arc_name ' +
          'reuses an exact-name arc whose derived status is not complete, else creates a new one ' +
          'attributed to the calling session. Assignee: explicit assignee_id wins, else defaults to ' +
          'the primary operator resolved by email at request time (500 if that user is missing or ' +
          'inactive). Priority derives from severity: ' +
          'client_blocking→1, launch_blocking→2, internal→3, absent→3. needs_review is always false.',
        bodySchema: [
          { name: 'session_external_id', type: 'string', required: true, description: 'Max 255 chars' },
          { name: 'title', type: 'string', required: true, description: 'Max 500 chars' },
          { name: 'description', type: 'object', required: false, description: 'Markdown / plain string / BlockNote array' },
          { name: 'arc_id', type: 'uuid', required: false, description: 'XOR with arc_name — 400 if both given' },
          { name: 'arc_name', type: 'string', required: false, description: 'XOR with arc_id' },
          { name: 'client_id', type: 'uuid', required: false, description: '' },
          { name: 'severity', type: 'string', required: false, description: 'client_blocking|launch_blocking|internal' },
          { name: 'assignee_id', type: 'uuid', required: false, description: 'Defaults to the primary operator (email lookup) if absent' },
          { name: 'due_date', type: 'ISO-8601', required: false, description: '' },
          { name: 'create_anyway', type: 'boolean', required: false, description: 'Work stage D: when open work already carries this session the answer is 200 {already_tracked: true, ...} and nothing is created (a client_blocking or launch_blocking severity is never answered that way); this is the owner own override (browser session or bast-chat lane only).' },
        ],
        responseExample: {
          id: 'uuid',
          title: 'string',
          status: 'not_started',
          priority: 'number',
          source: 'session',
          source_session_external_id: 'string',
          arc_id: 'uuid|null',
          arc: { id: 'uuid', name: 'string' },
          deduped: 'boolean',
        },
      },
    ],
  },
  {
    path: '/api/waiting-on-me',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary: 'Merged "everything waiting on Mike" feed: a 5-query task sweep (focus, overdue, awaiting-review, blocked, open-within-14d) plus live Oracle sessions with a waiting_on ask parked, plus (Clarity Phase 4a) the crisis strip / intake drawer email surfaces.',
        auth: 'required',
        queryParams: [
          { name: 'user_id', type: 'uuid', required: false, description: 'Tech users self-only (403 on mismatch); PM/Admin any user, defaults to self' },
        ],
        responseNotes:
          'Ready only (task abe6e46c): a task with an unfinished blocker (any status but done or abandoned; a blocker ' +
          'still in Triage holds it) is left out of every sweep and count. meta.counts.held is the number of the ' +
          "target user's open tasks held that way; it is never listed and never part of total. A task card's " +
          'waiting_since starts when the task became ready: the later of created_at and its last blocker finishing. ' +
          'Cross-query dedup: a task already emitted by an earlier query in the fixed order ' +
          '(focus > overdue > awaiting-review > blocked > open-within-14d) never appears twice. ' +
          'Task-sweep results route to `do`, EXCEPT awaiting-review, which routes to `review` ' +
          '(reviewer_id-scoped, not assignee-scoped). Session asks route by their own ask_queue ' +
          '(decide|answer|review|do); a session with no ask_queue set falls back to `do`. Session ' +
          'asks are not scoped by user_id — Oracle sessions have no per-Citadel-user ownership in ' +
          'this phase; the endpoint is the single merged view of everything waiting on Mike. ' +
          'Clarity Phase 4a: `crisis` (open+urgent email_asks, newest first) and `intake` ' +
          '(open+non-urgent email_asks, count + newest_at + items, newest first) are their OWN ' +
          'surface — email asks never merge into decide/answer/review/do. ' +
          'Clarity Phase 5: `waiting` merges decide+answer into ONE queue the UI reads (each ' +
          'item tagged `queue_type`: decision for former-decide, reply for former-answer), ' +
          'decide first then answer — `decide`/`answer` stay in the response, unchanged, for ' +
          'API back-compat for one release. Every card also carries `client` (task cards only; ' +
          'session_ask cards are always null, fall back to arc/"Other" client-side for the ' +
          'Review column\'s grouping) and `waiting_since` ("when this started waiting": for a ' +
          'task, the later of its created_at and its newest comment from a human — comments ' +
          'from Bast and the other service accounts are excluded, so an automated touch never ' +
          'resets the visible age; for a session, when it set the ask (waiting_on_since, falling back to last_event_at for a session that has not reported one)). ' +
          'Clarity Phase 6: intake email asks carry `intent` (general|meeting|sales, null=' +
          'general) and the proposed_event_* trio (null=no parsed meeting time, no ' +
          'Add-to-calendar affordance); `intake` additionally carries `lanes` — per-lane ' +
          'counts (general/meeting/sales, null intent counted as general) backing the header ' +
          'trigger chip\'s quiet counts. Clarity Phase 6b: intent additionally accepts ' +
          '"admin" (business-critical non-client mail: accountant/bookkeeper/banking/tax) — ' +
          'its own `lanes.admin` count, NEVER folded into `lanes.general` the way null is; ' +
          'the admin lane renders FIRST in both the trigger chip and the drawer grouping. ' +
          'Clarity Phase 7 — TRUTHFUL COUNTS (G6 fix): meta.counts gains `intake`/`crisis`; ' +
          '`total` now sums ALL SIX (decide+answer+review+do+intake+crisis) instead of ' +
          'silently excluding intake/crisis. PLATE RULE (Q16): a task under a project whose ' +
          'status is quote (still being estimated) or queue (approved, not started) ' +
          'contributes ZERO to `do` or its count — ad-hoc tasks with no project are never ' +
          'touched; it surfaces the instant the project flips in_progress. Scoped to the ' +
          '4 do-queue sweeps only (focus/overdue/blocked/open-within-14d) — awaiting-review ' +
          'is untouched. PRIORITY FLOAT: `do` is stable-sorted so priority-1 items float to ' +
          'the top, then priority-2, everything else keeping its existing relative order — ' +
          'applied once, after every source (all 4 sweeps + routed session asks) has landed.',
        responseExample: {
          waiting: [
            {
              type: 'task|session_ask',
              id: 'uuid',
              title: 'string',
              status: 'string',
              priority: 'number|null',
              severity: 'client_blocking|launch_blocking|internal|null',
              task_id: 'uuid|null',
              session_external_id: 'string|null',
              arc: { id: 'uuid', name: 'string' },
              client: { id: 'uuid', name: 'string' },
              waiting_since: 'ISO-8601|null',
              due_date: 'ISO-8601|null',
              queue_type: 'decision|reply',
            },
          ],
          decide: [],
          answer: [],
          review: [],
          do: [],
          crisis: [
            {
              id: 'uuid',
              message_id: 'string',
              thread_id: 'string|null',
              account: 'string',
              from_name: 'string|null',
              from_email: 'string',
              subject: 'string',
              gist: 'string|null',
              queue: 'decide|answer|review|do|null',
              severity: 'client_blocking|launch_blocking|internal|null',
              is_urgent: true,
              state: 'open|handled|dismissed|archive_requested',
              training_note: 'string|null',
              intent: 'general|meeting|sales|admin|null',
              proposed_event_at: 'ISO-8601|null',
              proposed_event_title: 'string|null',
              proposed_event_minutes: 'number|null',
              calendar_requested: 'boolean',
              calendar_event_id: 'string|null',
              draft_started_at: 'ISO-8601|null',
              draft_url: 'string|null',
              task_id: 'uuid|null',
              deep_link: 'string',
              received_at: 'ISO-8601',
            },
          ],
          intake: {
            count: 'number',
            newest_at: 'ISO-8601|null',
            lanes: { admin: 'number', general: 'number', meeting: 'number', sales: 'number' },
            items: [],
          },
          meta: {
            counts: {
              waiting: 'number',
              decide: 'number',
              answer: 'number',
              review: 'number',
              do: 'number',
              intake: 'number',
              crisis: 'number',
              total: 'number',
              held: 'number',
            },
          },
        },
      },
    ],
  },
  {
    path: '/api/email-asks',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary:
          'Clarity Phase 4b: machine-side read for the (staged, not-cron-wired) classifier — ' +
          'fetch pending archive intents (state=archive_requested) to execute in Gmail on its ' +
          'next pass. Same Bearer-auth util as /api/oracle/email-sync (no role gate).',
        auth: 'required',
        queryParams: [
          { name: 'state', type: 'string', required: false, description: 'open|handled|dismissed|archive_requested' },
          { name: 'account', type: 'string', required: false, description: 'Filter to one mailbox, e.g. mike@becomeindelible.com' },
          { name: 'calendar_requested', type: 'string', required: false, description: 'Clarity Phase 6 — only "true" is accepted; the machine-side calendar executor\'s read for pending Add-to-calendar requests' },
          { name: 'decided_by', type: 'string', required: false, description: 'Work stage B — only "mike" is accepted: the asks he put back with Undo (the classifier\'s calibration examples; subject and disposition_reason only are used)' },
          { name: 'limit', type: 'number', required: false, description: 'Work stage B — at most this many asks (1-200), newest first' },
          { name: 'offset', type: 'number', required: false, description: 'Skip this many of the newest matching asks first (0-100000). With limit or offset, meta.total is every matching ask and ties on received_at break by id' },
          { name: 'from', type: 'string', required: false, description: 'Sender name or address contains this text, any case (max 200)' },
          { name: 'subject', type: 'string', required: false, description: 'Every word (up to 8) appears in the subject, any case (max 200)' },
          { name: 'received_after', type: 'ISO-8601', required: false, description: 'received_at on or after this time; a bare date is midnight UTC' },
          { name: 'received_before', type: 'ISO-8601', required: false, description: 'received_at strictly before this time; a bare date is midnight UTC' },
          { name: 'thread', type: 'string', required: false, description: 'A Gmail thread or message id (the last part of a thread link); matches thread_id or message_id exactly. The front-session lane key may read this list to find the ask behind a link Mike names (task 9f587bd6).' },
        ],
        responseExample: {
          asks: [
            {
              id: 'uuid',
              message_id: 'string',
              account: 'string',
              subject: 'string',
              state: 'open|handled|dismissed|archive_requested',
              training_note: 'string|null',
              intent: 'general|meeting|sales|admin|null',
              proposed_event_at: 'ISO-8601|null',
              proposed_event_title: 'string|null',
              proposed_event_minutes: 'number|null',
              calendar_requested: 'boolean',
              calendar_event_id: 'string|null',
              draft_started_at: 'ISO-8601|null',
              draft_url: 'string|null',
              task_id: 'uuid|null',
              rfc_message_id: 'string|null',
              conversation_key: 'string|null',
              closed_at: 'ISO-8601|null',
              closed_reason: 'string|null',
              closed_by: 'string|null',
              received_at: 'ISO-8601',
            },
          ],
          meta: { total: 'number', offset: 'number', returned: 'number', remaining: 'number' },
        },
      },
    ],
  },
  {
    path: '/api/email-asks/{id}',
    group: 'clarity',
    methods: [
      {
        method: 'PATCH',
        summary:
          'Clarity Phase 4a/4b/6: the crisis strip\'s "Handled" action, the intake drawer\'s ' +
          'Dismiss/Open/Archive/Add-to-calendar actions, Mike\'s calibration note on a ' +
          'classification, and (Phase 6 addendum) the machine-side calendar executor\'s ' +
          'completion write. Admin, or the Porter lane key (the email classifier), which may write an ' +
          '"[auto] " training_note only over an empty note and may only clear calendar_requested; ' +
          'anything else it sends there is dropped and listed in ignored_fields. The front-session lane key (task 9f587bd6) may only ' +
          'close an open ask on Mike\'s word that it needs no reply: body { state: handled|dismissed } and nothing else (closed_reason and ' +
          'closed_by may be sent only as "mike"); the close is stamped closed_reason mike, closed_by mike. An ask already closed answers 200 ' +
          'with unchanged: true and no write; an ask whose task is security-tagged answers 409 and stays open for Mike\'s own tap.',
        auth: 'required',
        roles: ['admin'],
        bodySchema: [
          { name: 'state', type: 'string', required: false, description: 'open|handled|dismissed|archive_requested — archive_requested drops the ask out of the intake drawer immediately; the classifier executes the real Gmail archive machine-side' },
          { name: 'task_id', type: 'uuid', required: false, description: '404-checked against tasks if given' },
          { name: 'closed_reason', type: 'string', required: false, description: 'Work stage A: with_task | task_done | task_abandoned | no_action | waiting_them | answered_by_mike | answered_by_bast | meeting_booked | archived | mike | backfill | catchup. Only together with a state that leaves open (400 otherwise). Returning the state to open clears closed_at, closed_reason and closed_by.' },
          { name: 'closed_by', type: 'string', required: false, description: 'Work stage A: classifier | intake | task | mike | bast | backfill | catchup. Same rule as closed_reason. A porter write that would close an ask whose task is security-tagged keeps it open and lists state in ignored_fields.' },
          { name: 'conversation_key', type: 'string', required: false, description: 'Work stage A: RFC id of the conversation root (lowercased, no brackets, max 255). Written only over null; an existing key stays and conversation_key is listed in ignored_fields.' },
          { name: 'training_note', type: 'string', required: false, description: 'Clarity Phase 4b — Mike\'s own correction/calibration note (max 2000 chars); the classifier consumes recent notes as calibration examples machine-side' },
          { name: 'calendar_requested', type: 'boolean', required: false, description: 'Clarity Phase 6 — the meeting-lane card\'s "Add to calendar" button; flips the button to "queued for calendar ⏳" immediately' },
          { name: 'calendar_event_id', type: 'string', required: false, description: 'Clarity Phase 6 addendum — the machine-side calendar executor\'s completion write (max 255 chars, nullable). Setting it (including explicitly to null) ATOMICALLY flips calendar_requested back to false in the same update, regardless of what else the request body sent — the only transition out of "requested". Renders as "added ✓" once set.' },
          { name: 'draft_started_at', type: 'ISO-8601', required: false, description: 'Draft-started marker (2026-10-15) — machine-set by the classifier when Mike has a draft (not a reply) in the thread. Must be set or cleared together with draft_url (400 otherwise). Cleared automatically when state leaves open.' },
          { name: 'draft_url', type: 'string', required: false, description: 'Gmail link to the draft thread (max 1000, must start with https://mail.google.com/). Paired with draft_started_at; null clears both.' },
        ],
      },
    ],
  },
  {
    path: '/api/work/apply-decisions',
    group: 'clarity',
    methods: [
      {
        method: 'POST',
        summary: 'Work stage B: apply replayed intake decisions to open legacy email asks. Admin, or the Porter lane (the classifier --decide-replay --apply).',
        auth: 'required',
        roles: ['admin'],
        responseNotes:
          'Strict body, at most 300 items. Citadel recomputes every decision (decideReplay) and trusts none of the claims: the ask must be open, undecided and not held by his own reopen. ' +
          'Only no_action closes (never an urgent, admin or sales ask, never one linked to a security task); reply_mike, meeting, fyi (stored without closing, like meeting; refused to reply_mike for an urgent, admin or sales ask) and (urgent only) emergency are stored without closing; work is stored only on an ask already linked to a task; waiting_them is never applied. One exception to the admin floor and to already_decided: an item with floor_exempt provider_receipt that the server verifies itself (admin intent, not urgent, subject on its closed list for the provider whose domain sent it, no trouble wording in subject or gist) closes, and so does a stored reply_mike that a machine (intake, bast, other_copy) decided, never one he decided (why provider_receipt, provider_receipt_redecided). The same for floor_exempt password_notice, verified by shape only (subject exactly "[Site] Password Changed", a no-reply sender, not urgent, not sales; the server cannot see the site admin list, the classifier applies it) (why password_notice, password_notice_redecided). ' +
          'dry:true writes nothing; the dry run and the real run decide identically (and decision-replay answers the same). The real run closes with closed_reason no_action and closed_by backfill, and writes ONE Handled line with Undo for 72 hours; each mail also stays in the 30-day list with its own Undo. Owner only (skipped home_off writes nothing). Nothing is sent, drafted or changed in any mailbox.',
        bodySchema: [
          { name: 'dry', type: 'boolean', required: true, description: 'true plans only and writes nothing' },
          { name: 'items', type: 'object', required: true, description: 'Array (1-300): { ask_id (uuid), disposition (no_action|reply_mike|work|meeting|waiting_them|emergency|fyi), reason? (max 200), floor_exempt? (provider_receipt|password_notice) }' },
        ],
        responseExample: {
          dry: 'boolean',
          counts: { total: 'number', would_close: 'number', would_set: 'number', left: 'number', refused: 'number', by_disposition: { no_action: 'number' } },
          rows: [{ ask_id: 'uuid', verdict: 'close|set|leave|refused', disposition: 'string|null', why: 'string|null', now: { state: 'string', disposition: 'string|null' }, subject: 'string|null' }],
          closed: ['uuid'],
          set: ['uuid'],
          action_id: 'uuid|null',
          skipped: '"home_off"',
        },
      },
    ],
  },
  {
    path: '/api/work/backfill-links',
    group: 'clarity',
    methods: [
      {
        method: 'POST',
        summary:
          'Work stage A: the one-time tidy of email asks. Links open asks to the tasks they belong to and closes those whose task finished before they arrived. Admin, or the Porter lane (work-links/backfill.py).',
        auth: 'required',
        roles: ['admin'],
        responseNotes:
          'Strict body, at most 500 pairs and 1000 keys. Citadel recomputes every decision from its own data and trusts none of the claims: ' +
          'the ask must still be open and not linked to another task, the task must exist, and the basis must hold (source_ref: the task is email-sourced and its source_ref is the ask message id; ' +
          'cross_mailbox: the task source ask is another copy of the message or sits in its conversation; mint_ledger and registry: the ask shares a conversation with the task source or an ask linked to it, or the task origin_url is the ask deep link). ' +
          'An ask closes only when its task is done or abandoned AND the ask was received at or before the task finished (completed_at, else last update); later asks are listed, not closed. ' +
          'Asks of a security-tagged task and urgent asks are linked, never closed. A task held after an Undo closes nothing. Keys are written only over null. ' +
          'dry:true writes nothing and returns the counts; the dry run and the real run decide identically. The real run writes one Handled line with Undo for 72 hours. Nothing is sent, drafted or changed in any mailbox.',
        bodySchema: [
          { name: 'dry', type: 'boolean', required: true, description: 'true plans only and writes nothing' },
          { name: 'pairs', type: 'object', required: false, description: 'Array (max 500): { ask_id | message_id (one of), task_id, basis: mint_ledger | registry | source_ref | cross_mailbox }' },
          { name: 'keys', type: 'object', required: false, description: 'Array (max 1000): { ask_id, rfc_message_id?, conversation_key? } written only over null (lowercased, no brackets)' },
        ],
        responseExample: {
          dry: 'boolean',
          counts: {
            open_total: 'number',
            linkable_by_basis: { mint_ledger: 'number', registry: 'number', source_ref: 'number', cross_mailbox: 'number' },
            with_open_task: 'number',
            would_close: 'number',
            left_open_after_done: 'number',
            keys_set: 'number',
            unmatched: 'number',
            held_security: 'number',
            held_urgent: 'number',
            held_undone: 'number',
          },
          lists: { would_close: [{ ask_id: 'uuid', task_id: 'uuid', task_title: 'string', ask_subject: 'string', received_at: 'ISO-8601' }], left_open_after_done: ['same shape'], held_security: ['same shape'], unmatched: [{ ref: 'string', task_id: 'uuid', reason: 'string' }] },
          applied: { keys_set: 'number', linked: 'number', closed: 'number', action_id: 'uuid|null' },
        },
      },
    ],
  },
  {
    path: '/api/work/{key}/state',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary:
          'Work stage D: the one derived state of a project or a task and everything attached to it (email conversations, sessions, sends, deploys, commits, calendar events, waits). {key} is project:<uuid> or task:<uuid>. The owner session, or the bast, oracle, bast-chat and porter lanes.',
        auth: 'required',
        roles: ['admin'],
        responseNotes:
          'state is done > looks_done > waiting_them > with_<name> (bast, sabeen, mike, ...) > open, derived in one place (lib/work/state.ts); line is the plain sentence ("With Bast since Nov 2", "Waiting on Kelly since Nov 5", "Looks done: live receipt Nov 4. Close it?"). ' +
          'live_session is true when a running session is attached: the worker keeps off. GET /api/work/task/{id}/state is the same answer under the path the worker spawn gate reads. Read only; 404 when the work does not exist.',
        responseExample: {
          target_key: 'project:<uuid>|task:<uuid>',
          type: 'project|task',
          id: 'uuid',
          name: 'string',
          href: 'string',
          status: 'string',
          state: 'done|looks_done|waiting_them|with_<name>|open',
          since: 'ISO-8601|null',
          line: 'string',
          attached: [{ link_id: 'uuid', kind: 'email|session|send|deploy|commit|calendar|wait|folder', ref: 'string', label: 'string', line: 'string', href: 'string|null', at: 'ISO-8601', attached_by: 'auto|mike|bast|intake', target_key: 'string' }],
          evidence: [{ kind: 'string', at: 'ISO-8601', line: 'string', href: 'string|null', source: 'string' }],
          live_session: 'boolean',
        },
      },
    ],
  },
  {
    path: '/api/work/attach',
    group: 'clarity',
    methods: [
      {
        method: 'POST',
        summary: 'Work stage D: attach a source to a piece of work, or propose it (one question with a link on each candidate when the match is unclear). Admin, or the porter, oracle and bast-chat lanes.',
        auth: 'required',
        roles: ['admin'],
        responseNotes:
          'Strict body. Send target_key (attach there) or propose: true (Citadel works out the candidates). A clear match (exactly one candidate, basis same_conversation, plan_folder or prior_choice) attaches quietly with a Handled line and Undo; anything else is ONE question on the owner home screen ' +
          '(buttons: one per candidate, New project, Just a task when one_deliverable is true, Not work). A finished project or task is never a candidate and is refused as a target (409 target_finished); a source already on other work is refused (409 already_attached). ' +
          'Attaching writes only work_link and the email asks task_id and project_id stamps (Undo puts them back); it never closes, deletes or sends anything. skipped home_off means no home owner is on the home view and nothing was written.',
        bodySchema: [
          { name: 'kind', type: 'string', required: true, description: 'email | session | send | deploy | commit | calendar | wait | folder' },
          { name: 'ref', type: 'string', required: true, description: 'conversation key | session external id | outbox id | deploy id | sha@repo | event id | wait id | folder path (max 300)' },
          { name: 'label', type: 'string', required: false, description: 'A short plain label (max 300)' },
          { name: 'target_key', type: 'string', required: false, description: 'project:<uuid> or task:<uuid>. XOR with propose.' },
          { name: 'propose', type: 'boolean', required: false, description: 'true. XOR with target_key.' },
          { name: 'candidates', type: 'string[]', required: false, description: 'Propose only: at most 8 target keys, live ones only; a named list is always a question' },
          { name: 'client_id', type: 'uuid', required: false, description: 'Propose only: the sender client when the caller knows it' },
          { name: 'cwd', type: 'string', required: false, description: 'Propose only, sessions: the working folder (plan_folder, Wright client folder and prior folder choices)' },
          { name: 'repo_remote', type: 'string', required: false, description: 'Propose only, sessions: the git remote (matches a site repo_url)' },
          { name: 'one_deliverable', type: 'boolean', required: false, description: 'Propose only: the source names one deliverable, so Just a task is offered. Default false.' },
        ],
        responseExample: { result: 'attached|already|proposed|dismissed|none|skipped', link_id: 'uuid', target_key: 'string', name: 'string', action_id: 'uuid|null', candidates: [{ target_key: 'string', label: 'string', href: 'string' }], skipped: '"home_off"' },
      },
    ],
  },
  {
    path: '/api/work/evidence',
    group: 'clarity',
    methods: [
      {
        method: 'POST',
        summary: 'Work stage D: what a source saw about a piece of work. Code paths only. The bast, courier, porter and oracle lanes, and the owner session.',
        auth: 'required',
        roles: ['admin'],
        responseNotes:
          'Strict body, 1 to 100 items. Each item names where it belongs (target_key) or the source it came from (from: {kind, ref}; its active links are the targets). One plain line of at most 300 characters, no mail text, dashes replaced. ' +
          'Idempotent on (target, kind, ref, at). Changes no task, project or link.',
        bodySchema: [
          { name: 'items', type: 'object', required: true, description: 'Array (1-100): { kind: their_message|our_reply|send|deploy|live|commit|gate|delivered_file|meeting_held|mike_quote|bast_run|client_approval, ref, at (ISO), line (max 300), href?, source (max 30), target_key | from }' },
        ],
        responseExample: { written: 'number', duplicates: 'number', unattached: 'number' },
      },
    ],
  },
  {
    path: '/api/email-asks/{id}/create-task',
    group: 'clarity',
    methods: [
      {
        method: 'POST',
        summary: 'Clarity Phase 4a: the "Create" / "Create + open" backend — turns an email ask into a real Task. Admin-only.',
        auth: 'required',
        roles: ['admin'],
        responseNotes:
          'Idempotent: if the ask already has task_id set (and that task still exists), returns ' +
          'it as-is with 200 — never creates a second Task. Otherwise creates one: title is the ' +
          'subject with a leading Re:/Fwd: prefix stripped (repeated/case-insensitive); ' +
          'description is the gist + the deep link; source=email, source_ref=message_id, ' +
          'origin_url=deep_link; client_id matched by from_email\'s domain against every ' +
          'non-deleted Client.email domain (null if no match — never guessed); assignee ' +
          'defaults to the primary operator (same email-lookup helper as /api/session-tasks); ' +
          'priority derives from the ask\'s severity via the same client_blocking->1/' +
          'launch_blocking->2/internal->3 mapping session-tasks uses (lib/ask-severity.ts). ' +
          'arc_id/arc_name reuse the exact same shared resolution as session-tasks ' +
          '(lib/arc-resolution.ts). sop_id is a pure passthrough — no SOP-guessing logic exists ' +
          'yet (out of v1 scope). Sets email_ask.task_id + state=handled on success. ' +
          'Clarity Phase 7 — when the created task resolves to an arc, ALSO stamps the ' +
          'email_ask\'s own arc_id (not just the task\'s), same as a manual ' +
          'POST .../attach would. Work stage D: when the conversation is already attached to open work (a project or another task) the answer is 200 {already_tracked: true, task, project, target_key, name, href, state} and nothing is created; an urgent ask is never answered that way; create_anyway (the owner session only) overrides.',
        bodySchema: [
          { name: 'create_anyway', type: 'boolean', required: false, description: 'Work stage D: the owner own override after already_tracked (a browser session only)' },
          { name: 'arc_id', type: 'uuid', required: false, description: 'XOR with arc_name — 400 if both given' },
          { name: 'arc_name', type: 'string', required: false, description: 'XOR with arc_id' },
          { name: 'sop_id', type: 'uuid', required: false, description: 'Passthrough only, no resolution logic' },
        ],
        responseExample: {
          id: 'uuid',
          title: 'string',
          status: 'not_started',
          priority: 'number',
          source: 'email',
          origin_url: 'string',
          client_id: 'uuid|null',
          arc_id: 'uuid|null',
        },
      },
    ],
  },
  {
    path: '/api/email-asks/{id}/attach',
    group: 'clarity',
    methods: [
      {
        method: 'POST',
        summary:
          'Clarity Phase 7 (Seeing Stone Reckoning P1) — email<->arc/task attachment. When ' +
          'Mike rules an email actionable, it leaves the intake drawer and attaches directly ' +
          'to an arc OR task (exactly one per call). Admin-only.',
        auth: 'required',
        roles: ['admin'],
        responseNotes:
          'Sets state=handled the instant either FK is set (same "resolved from Mike\'s ' +
          'perspective" convention as the drawer\'s other actions). Idempotent: re-POSTing ' +
          'the same {arc_id} or {task_id} just re-confirms — no error, no duplicate side ' +
          'effect. 400 if neither or both of arc_id/task_id are given; 404 if the given ' +
          'arc/task does not exist.',
        bodySchema: [
          { name: 'arc_id', type: 'uuid', required: false, description: 'Exactly one of arc_id/task_id required' },
          { name: 'task_id', type: 'uuid', required: false, description: 'Exactly one of arc_id/task_id required' },
        ],
        responseExample: {
          id: 'uuid',
          arc_id: 'uuid|null',
          task_id: 'uuid|null',
          state: 'handled',
        },
      },
    ],
  },
  {
    path: '/api/today',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary: 'List Today picks (the day\'s chosen commitments) with joined arc/task/session/charter/accord summaries and a derived per-type primary action.',
        auth: 'required',
        roles: ['admin'],
        queryParams: [
          { name: 'date', type: 'string', required: false, description: 'YYYY-MM-DD in the requester\'s resolved timezone. Defaults to today in that zone.' },
        ],
        responseNotes:
          'Clarity Phase 3d: "today"/date resolves to the REQUESTING USER\'s own timezone ' +
          '(UserPreference.timezone -> CITADEL_DISPLAY_TZ env -> America/New_York — see ' +
          'lib/services/user-timezone.ts), not a plain UTC calendar day. `timezone` in the ' +
          'response is that resolved zone; the client formats every rendered time in it. ' +
          'Clarity Phase 7 — item_type=lead\'s ref is now Accord (`accord`/`accord_id`), not ' +
          'Charter; `charter`/`charter_id` stay populated for BACK-COMPAT rendering of any ' +
          'pre-rewire lead pick that still only carries a charter_id.',
        responseExample: {
          date: 'YYYY-MM-DD',
          timezone: 'America/New_York',
          picks: [
            {
              id: 'uuid',
              date: 'ISO-8601',
              item_type: 'arc|task|session|lead|note',
              arc_id: 'uuid|null',
              arc: { id: 'uuid', name: 'string', status: 'empty|open|complete', task_count: 'number' },
              task_id: 'uuid|null',
              task: { id: 'uuid', title: 'string', status: 'string', promised_to: 'string|null' },
              session_external_id: 'string|null',
              session: { external_id: 'string', title: 'string|null', status: 'string', remote_url: 'string|null', goal: 'string|null' },
              charter_id: 'uuid|null',
              charter: { id: 'uuid', name: 'string' },
              accord_id: 'uuid|null',
              accord: { id: 'uuid', name: 'string', status: 'string' },
              label: 'string|null',
              sort: 'number',
              completed_at: 'ISO-8601|null',
              calendar_event_id: 'string|null',
              primary_action: { kind: 'respond|resume|arc|quest|charter|toggle' },
              created_at: 'ISO-8601',
              updated_at: 'ISO-8601',
            },
          ],
          meta: { total: 'number', uncompleted: 'number', cap: 5 },
        },
      },
      {
        method: 'POST',
        summary: 'Add a Today pick. Exactly one of arc_id/task_id/session_external_id/accord_id (or `label` for a note) identifies the pick — validated here, not the DB.',
        auth: 'required',
        roles: ['admin'],
        responseNotes:
          'WIP ceiling: a 6th uncompleted pick for the date is rejected with 409 (finish or drop one first). ' +
          'Exactly-one-ref validation returns 400. arc_id/task_id/accord_id are 404-checked against their tables; ' +
          'session_external_id is not (Oracle sessions are not a DB relation here). ' +
          'Clarity Phase 7 — item_type=lead validates/writes against Accord now (the real ' +
          'pipeline entity), not Charter (a signed contract, the semantic opposite of a ' +
          'lead). charter_id is accepted at the schema level only for back-compat — it is ' +
          'rejected as a stray ref on every type, including lead, so no NEW pick can ever ' +
          'be created against it.',
        bodySchema: [
          { name: 'date', type: 'string', required: false, description: 'YYYY-MM-DD; defaults to today in the requester\'s resolved timezone (see GET\'s responseNotes)' },
          { name: 'item_type', type: 'string', required: true, description: 'arc|task|session|lead|note' },
          { name: 'arc_id', type: 'uuid', required: false, description: 'Required (and only) for item_type=arc' },
          { name: 'task_id', type: 'uuid', required: false, description: 'Required (and only) for item_type=task' },
          { name: 'session_external_id', type: 'string', required: false, description: 'Required (and only) for item_type=session' },
          { name: 'accord_id', type: 'uuid', required: false, description: 'Clarity Phase 7 — required (and only) for item_type=lead. Replaces charter_id as the lead write target.' },
          { name: 'label', type: 'string', required: false, description: 'Required (and only) for item_type=note; an override display string on other types' },
          { name: 'sort', type: 'number', required: false, description: '' },
        ],
      },
    ],
  },
  {
    path: '/api/today/{id}',
    group: 'clarity',
    methods: [
      {
        method: 'PATCH',
        summary: 'Update a Today pick: sort, completed_at (quiet completion toggle), label, date (move to a different day), or calendar_event_id. The pick\'s type/ref is never re-pointed here.',
        auth: 'required',
        roles: ['admin'],
        bodySchema: [
          { name: 'sort', type: 'number', required: false, description: '' },
          { name: 'completed_at', type: 'ISO-8601', required: false, description: 'Set to complete; null to un-complete; absent to leave untouched' },
          { name: 'label', type: 'string', required: false, description: '' },
          { name: 'date', type: 'string', required: false, description: 'Clarity Phase 7 — YYYY-MM-DD, moves the pick to a different day (previously silently ignored). Never re-validated against the destination day\'s WIP cap.' },
          { name: 'calendar_event_id', type: 'string', required: false, description: 'Clarity Phase 7 — the pick<->calendar-event link (CalendarEvent.event_id, matched by string, not a DB relation). null clears it; absent leaves untouched.' },
        ],
      },
      {
        method: 'DELETE',
        summary: 'Remove a Today pick. This removes only the pick row — never the underlying arc/task/session/charter.',
        auth: 'required',
        roles: ['admin'],
        responseExample: { success: true },
      },
    ],
  },
  {
    path: '/api/today/calendar',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary: 'Day timed calendar events (title/REAL start/end) for the time-shape track, plus a 5-day week aggregation (committed-load minutes/count + due-task counts per day) for the week capacity strip.',
        auth: 'required',
        roles: ['admin'],
        queryParams: [
          { name: 'date', type: 'string', required: false, description: 'YYYY-MM-DD in the requester\'s resolved timezone. Defaults to today in that zone; the week strip runs this date + 4 forward days.' },
          { name: 'days', type: 'number', required: false, description: 'Clarity Phase 5 — how many forward days the `week` aggregation covers (1-31). Defaults to 5 (the Today header\'s own week strip, unchanged); the Soothsayer requests 7.' },
        ],
        responseNotes:
          'Clarity Phase 3b: reads the calendar_events table (synced via POST /api/oracle/calendar-sync ' +
          'from Mike\'s real Google Calendar) — real start/end durations, no more assumed duration. ' +
          'All-day events are excluded from `meetings` entirely and returned separately in `allDay`. ' +
          'Clarity Phase 8 — `meetings`/`allDay` entries carry description/meet_url/location/attendees ' +
          '(synced from Google via calendar-sync; all nullable, cleared on the next sync pass if removed ' +
          'upstream) so a clock-strip event is a clickable context card. ' +
          '`week[].meeting_minutes` is each day\'s real per-event duration PLUS a 20-minute leading prep ' +
          'window and a 15-minute trailing recovery buffer around every timed meeting (Clarity Phase 5 — ' +
          'mutually truncated against neighboring meetings, clamped to the day start, never double-counted; ' +
          'see MEETING_PREP_MINUTES/MEETING_RECOVERY_MINUTES / sumCommittedMinutesWithBuffer in ' +
          'components/domain/oracle/today/time-shape-logic.ts, the single shared implementation). Response ' +
          'is deliberately "dumb" otherwise — fill-percent/packed-tint encoding is computed client-side so ' +
          'the day track, week strip, and future planning views share one capacity encoding implementation. ' +
          'Clarity Phase 3d: day windows (both the single day and the week) are computed in the REQUESTING ' +
          'USER\'s own resolved timezone (UserPreference.timezone -> CITADEL_DISPLAY_TZ env -> ' +
          'America/New_York — lib/services/user-timezone.ts), not UTC — an 8pm-ET event now correctly ' +
          'belongs to its ET calendar date even though the same instant is already tomorrow in UTC. ' +
          '`timezone` in the response is that resolved zone; the client renders the time-shape\'s display ' +
          'window and every clock/hour label in it, never a guess.',
        responseExample: {
          date: 'YYYY-MM-DD',
          timezone: 'America/New_York',
          meetings: [{
            id: 'string', title: 'string', start: 'ISO-8601', end: 'ISO-8601',
            description: 'string|null', meet_url: 'string|null', location: 'string|null',
            attendees: '{email,display_name,response_status,organizer,self}[]|null',
          }],
          allDay: [{
            id: 'string', title: 'string', start: 'ISO-8601', end: 'ISO-8601',
            description: 'string|null', meet_url: 'string|null', location: 'string|null',
            attendees: '{email,display_name,response_status,organizer,self}[]|null',
          }],
          week: [
            { date: 'YYYY-MM-DD', meeting_minutes: 'number', meetings_count: 'number', due_tasks_count: 'number' },
          ],
        },
      },
    ],
  },
  {
    path: '/api/ritual-runs',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary: "Clarity Phase 7/8 — the ritual gate's backing store: has the morning ritual run, bailed, or been quick-started for a given day+kind?",
        auth: 'required',
        roles: ['admin'],
        queryParams: [
          { name: 'kind', type: 'string', required: false, description: 'Defaults to "morning" — the only kind currently used.' },
          { name: 'date', type: 'string', required: false, description: 'YYYY-MM-DD in the requester\'s resolved timezone; defaults to today in that zone.' },
        ],
        responseExample: {
          date: 'YYYY-MM-DD', kind: 'morning',
          ran_at: 'ISO-8601|null', bailed_at: 'ISO-8601|null',
          quickstart_at: 'ISO-8601|null',
        },
      },
      {
        method: 'POST',
        summary: 'Records a ritual action for the day: ran, bailed, or a quickstart-flagged ran.',
        auth: 'required',
        roles: ['admin'],
        responseNotes:
          'Idempotent upsert keyed on date+kind — repeat POSTs never duplicate a row and never regress ' +
          'the other timestamp (a bail is never clobbered by a later ran, and vice versa; each action only ' +
          'touches its own field). Clarity Phase 8 — quickstart:true (only meaningful with action=\'ran\') ' +
          'additionally stamps quickstart_at, recording that the gate was satisfied via the Quick-start door ' +
          'rather than a full ritual; a later plain ran the same day never clears an already-set quickstart_at.',
        bodySchema: [
          { name: 'action', type: 'string', required: true, description: '"ran" or "bailed"' },
          { name: 'kind', type: 'string', required: false, description: 'Defaults to "morning".' },
          { name: 'date', type: 'string', required: false, description: 'YYYY-MM-DD; defaults to today in the requester\'s resolved timezone.' },
          { name: 'quickstart', type: 'boolean', required: false, description: 'Clarity Phase 8 — stamps quickstart_at alongside ran_at when action=\'ran\'.' },
        ],
        responseExample: {
          date: 'YYYY-MM-DD', kind: 'morning',
          ran_at: 'ISO-8601|null', bailed_at: 'ISO-8601|null',
          quickstart_at: 'ISO-8601|null',
        },
      },
    ],
  },
  {
    path: '/api/today/due-soon',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary: 'Clarity Phase 4a: the due-soon row at the foot of Today — the requester\'s own tasks due within a rolling 24h window that are NOT already picked for today.',
        auth: 'required',
        roles: ['admin'],
        queryParams: [
          { name: 'date', type: 'string', required: false, description: 'YYYY-MM-DD in the requester\'s resolved timezone; only used to determine which today_picks to exclude against. Defaults to today in that zone.' },
        ],
        responseNotes:
          'The 24h window is REAL rolling time from the request instant (now to now+24h), ' +
          'never a calendar-day cutoff — immune to the UTC-vs-zoned-date bug class that hit ' +
          'the Phase 3 seed fixtures while baselining this phase (see lib/email-asks.ts\'s ' +
          'isDueSoon). Scoped to status not in (done, abandoned), assignee_id = requester, and ' +
          'excludes any task_id already present in that date\'s today_picks (item_type=task). ' +
          'Adding one to Today uses the existing POST /api/today (item_type=task, task_id) — no ' +
          'separate endpoint for that action.',
        responseExample: {
          date: 'YYYY-MM-DD',
          timezone: 'America/New_York',
          tasks: [
            { id: 'uuid', title: 'string', status: 'string', priority: 'number', due_date: 'ISO-8601', promised_to: 'string|null' },
          ],
          meta: { total: 'number' },
        },
      },
    ],
  },
  {
    path: '/api/oracle/soothsayer',
    group: 'clarity',
    methods: [
      {
        method: 'GET',
        summary:
          'Clarity Phase 5 — The Soothsayer: the week-plan visualization. One consolidated, ' +
          'read-only aggregation (today + next 6 days\' picks, the can-never-lose-an-arc ' +
          '"no day assigned" list, and the collapsed "snoozed" row) over the SAME today_picks ' +
          'rows /api/today already reads/writes — no new planning model. Admin-only, same gate ' +
          'as /api/today.',
        auth: 'required',
        roles: ['admin'],
        queryParams: [
          { name: 'date', type: 'string', required: false, description: 'YYYY-MM-DD in the requester\'s resolved timezone — the window\'s anchor ("today") day. Defaults to today in that zone; the window always runs this date + 6 forward days (7 total).' },
        ],
        responseNotes:
          '`days[].picks` uses the exact same per-type-joined shape as GET /api/today\'s own ' +
          '`picks` (shared via lib/services/today-picks-shape.ts so the two never drift), with ' +
          'arc summaries additionally carrying `progress_percent` (the day columns render ' +
          '"arc name + progress"). `days[].meeting_count`/`meeting_minutes` fold in the 20-minute ' +
          'prep + 15-minute recovery buffer around every timed meeting, same shared ' +
          'sumCommittedMinutesWithBuffer implementation as /api/today/calendar. ' +
          '`unplanned.arcs` = every OPEN, un-snoozed arc with no arc-type pick dated today-or-' +
          'later; `unplanned.sessions` = every LIVE (not ended/stale) Oracle session with no ' +
          'session-type pick dated today-or-later — this is evaluated across ALL arcs/sessions, ' +
          'not just the 7-day window, since the guarantee is "never silently lose one", not ' +
          '"never lose one within the visible window". `snoozed.arcs` = arcs with snoozed_until ' +
          'in the future, oldest-wake-date first. Assigning an unplanned item to a day uses the ' +
          'existing POST /api/today (respecting its per-day WIP cap, 409 on the 6th); snoozing ' +
          'uses the existing PATCH /api/arcs/{id} (snoozed_until).',
        responseExample: {
          timezone: 'America/New_York',
          days: [
            {
              date: 'YYYY-MM-DD',
              picks: [],
              meeting_count: 'number',
              meeting_minutes: 'number',
            },
          ],
          unplanned: {
            arcs: [
              {
                id: 'uuid',
                name: 'string',
                status: 'empty|open|complete',
                client_id: 'uuid|null',
                client: { id: 'uuid', name: 'string' },
                task_count: 'number',
                progress_percent: 'number',
                snoozed_until: 'ISO-8601|null',
              },
            ],
            sessions: [
              {
                external_id: 'string',
                title: 'string|null',
                status: 'string',
                remote_url: 'string|null',
                goal: 'string|null',
                cwd: 'string|null',
              },
            ],
          },
          snoozed: { arcs: [] },
          meta: { windowStart: 'YYYY-MM-DD', windowEnd: 'YYYY-MM-DD', windowEndInstant: 'ISO-8601' },
        },
      },
    ],
  },
  {
    path: '/api/oracle/backfill-covers',
    group: 'clarity',
    methods: [
      {
        method: 'POST',
        summary:
          'Clarity Phase 7 (Seeing Stone Reckoning) — one-time (idempotent, re-runnable) ' +
          'backfill: assigns cover_url to every existing arc and every OPEN task (not_started, ' +
          'in_progress, review, blocked) that does not already have one. Same resolution chain ' +
          'as creation-time assignment (client og:image where resolvable, else a deterministic ' +
          'pool pick — see lib/services/cover-assignment.ts). Only ever touches rows where ' +
          'cover_url IS NULL, so re-running after a first successful pass is a fast no-op. ' +
          'Admin-only.',
        auth: 'required',
        roles: ['admin'],
        queryParams: [
          { name: 'dry_run', type: 'boolean', required: false, description: 'When "true", reports counts without writing anything.' },
        ],
        responseExample: {
          dry_run: 'boolean',
          arcs_found_missing: 'number',
          tasks_found_missing: 'number',
          arcs_backfilled: 'number',
          tasks_backfilled: 'number',
          arcs_remaining_null: 'number',
          tasks_remaining_null: 'number',
        },
        responseNotes:
          'The acceptance criterion is arcs_remaining_null === 0 && tasks_remaining_null === 0 ' +
          'after a real (non-dry-run) pass — zero cover-less cards.',
      },
    ],
  },
];
