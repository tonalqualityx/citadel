/**
 * Lane scopes for machine API keys (fleet item 6).
 *
 * A key that carries a `lane:<name>` scope may call only the routes listed for that lane below.
 * The route a request is for comes from the `x-citadel-route` header ("<METHOD> <pathname>"),
 * which `proxy.ts` always overwrites, so a caller cannot choose it.
 *
 * Without `scope-mode:enforce` a lane key is in shadow: a call outside the lane is allowed and a
 * violation row is written. With it, the call is refused with 403. Keys with no lane scope are
 * not touched by any of this.
 *
 * Lanes carry job names (Porter, Bellringer, Courier, Bast); lanes that fit no job keep a plain
 * label. Every lane key is minted for the Bast user except Troubador, Oracle and Dox, which keep their
 * service users (LANE_IDENTITY). Each allowlist was built from the code of the lane's readers on
 * 2026-10-22 (inventory in the fleet-6 notes). Patterns are literal path segments plus `:param` segments; no regex comes from
 * data. A `:param` segment never matches a static sibling route listed in `except`.
 */

export const ROUTE_HEADER = 'x-citadel-route';
export const LANE_SCOPE_PREFIX = 'lane:';
export const ENFORCE_SCOPE = 'scope-mode:enforce';

export const LANES = [
  'courier',
  'bellringer',
  'portal-chat-machine',
  'qbo',
  'porter',
  'wright',
  'clarity',
  'bast',
  'audit-lane',
  'troubador',
  'oracle',
  'design-worker',
  'bast-chat',
  'design-track',
  'design-notes',
  'dox',
  'triage-desk',
  'front-session',
  'content-feed',
] as const;

export type Lane = (typeof LANES)[number];

/**
 * Lanes that are enforced whatever the key says (W8.2 H3). The design-worker, bast-chat, design-track and
 * design-notes lanes (and Dox, the office manager) were born enforced: their keys must carry scope-mode:enforce (refused at mint and PATCH,
 * lib/auth/key-scopes.ts), and a key planted without it is still refused outside the lane instead of running in
 * shadow. The fleet-6 lanes keep shadow mode for their staged rollout, so they are not listed here.
 */
export const ALWAYS_ENFORCED_LANES: readonly Lane[] = ['design-worker', 'bast-chat', 'design-track', 'design-notes', 'dox', 'triage-desk', 'front-session', 'content-feed'];
export type LaneMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface LaneRoute {
  method: LaneMethod;
  pattern: string;
}

const r = (method: LaneMethod, pattern: string): LaneRoute => ({ method, pattern });

/** Who each lane's key is minted for (Mike's ruling 2026-10-22: lanes stop acting as Mike). */
export const LANE_IDENTITY: Record<Lane, 'bast' | 'troubador' | 'oracle' | 'design-worker' | 'dox'> = {
  courier: 'bast',
  bellringer: 'bast',
  'portal-chat-machine': 'bast',
  qbo: 'bast',
  porter: 'bast',
  wright: 'bast',
  clarity: 'bast',
  bast: 'bast',
  'audit-lane': 'bast',
  troubador: 'troubador',
  oracle: 'oracle',
  'design-worker': 'design-worker',
  'bast-chat': 'bast',
  'design-track': 'bast', // the Bast runner (portal v2, SPEC 6.1a); never the design worker
  'design-notes': 'bast', // the meeting intake's design statements (portal v2, SPEC 8.1); never the design worker
  dox: 'dox', // the office manager (operating model, PLAN-dox-office-manager): his own user, dox@indelible.bot (migration 20261121090000_dox_user), stamped as lane dox
  'triage-desk': 'bast', // a Claude session reading a card's chat and editing the card (PLAN-triage-investigations decision 5): Bast user, stamped as lane triage-desk
  'front-session': 'bast', // the front session Mike talks to from his phone (project 1e374bad): Bast user, stamped as lane front-session; it reads a Triage card and releases it on Mike's clear yes to a release question that showed its why, records his words on a card as a silent internal comment, answers a card's question with his words, sorts a Triage card (kind and project link), reads the Quest Board pool, and writes Mike's Quest Board (sets, adds to, drops from and reorders today's list, flags an emergency, records a talk, reads the skips and the tiles), reads the API docs, finds an email ask and closes it on Mike's word that it needs no reply, nothing else
  'content-feed': 'bast', // the machine content pipelines (KNT, Indelible daily) reporting where each piece is (task c68ba92d; spec implementation/plans/content-pipeline-screen.md 6.6): Bast user, one route
};

export const LANE_ROUTES: Record<Lane, readonly LaneRoute[]> = {
  // Courier (mail). citadel-mail/drain_outbox.py; citadel-approvals/approval-sender.py
  courier: [
    r('GET', '/api/email-outbox'),
    r('POST', '/api/email-outbox/:id/claim'),
    r('POST', '/api/email-outbox/:id/sent'),
    r('POST', '/api/email-outbox/:id/failed'),
    // Work stage D: what the courier sent, reported as evidence on the work it belongs to
    r('POST', '/api/work/evidence'),
    r('GET', '/api/approval-requests'),
    r('PUT', '/api/approval-requests/:id/sending'),
    r('PUT', '/api/approval-requests/:id/sent'),
    r('PUT', '/api/approval-requests/:id/send-error'),
    r('GET', '/api/portal-notices'),
    r('PUT', '/api/portal-notices/:id/sending'),
    r('PUT', '/api/portal-notices/:id/sent'),
    r('PUT', '/api/portal-notices/:id/send-error'),
  ],
  // Bellringer (clocks). citadel-wait-sweep.sh, citadel-unblock-sweep.sh, citadel-needs-mike-sweep.sh, the worker runner's
  // unblock call, pipeline/router/runway_cron.py, the citadel-gardener session (read only)
  bellringer: [
    r('POST', '/api/waits/sweep'),
    r('POST', '/api/tasks/unblock-sweep'),
    r('POST', '/api/tasks/needs-mike-sweep'),
    r('GET', '/api/tasks'),
    r('POST', '/api/tasks'),
    r('GET', '/api/charters'),
    r('GET', '/api/docs'),
  ],
  // Portal chat machine. portal-chat pc_common readers (ingest_replies, sweep_call,
  // sync_site_pages, backfill_analytics_ids), runner.py bot calls, flags.py
  'portal-chat-machine': [
    r('POST', '/api/portal-chat/inbound'),
    r('POST', '/api/portal-chat/inbound/attachments'),
    r('POST', '/api/portal-chat/sweep'),
    r('GET', '/api/portal-chat/status'),
    r('GET', '/api/sites'),
    r('GET', '/api/sites/:id/pages'),
    r('PUT', '/api/sites/:id/pages'),
    r('GET', '/api/tasks'),
    r('GET', '/api/tasks/:id'),
    r('PATCH', '/api/tasks/:id'),
  ],
  // QBO invoice sync. qbo-bridge/sync_invoices.py
  qbo: [
    r('GET', '/api/clients'),
    r('PATCH', '/api/clients/:id'),
    r('POST', '/api/clients/:id/invoices/sync'),
  ],
  // Porter (intake). oracle/clarity/email-classifier.py, inbound/ib_lookups.py,
  // citadel-tasks/create-task.py + content-record.py + work-links/backfill.py + hooks/citadel-done-guard.sh,
  // pipeline/router/citadel_client.py (meetings, infer), the meeting-sync session
  porter: [
    r('GET', '/api/docs'),
    r('GET', '/api/users'),
    r('GET', '/api/clients'),
    r('GET', '/api/sites'),
    r('GET', '/api/sops'),
    r('GET', '/api/sops/:id'),
    r('GET', '/api/projects'),
    r('GET', '/api/accords'),
    r('GET', '/api/charters'),
    r('GET', '/api/contacts/resolve'),
    r('GET', '/api/approval-requests'),
    r('POST', '/api/approval-requests/:id/reply'),
    r('GET', '/api/tasks'),
    r('POST', '/api/tasks'),
    r('GET', '/api/tasks/:id'),
    r('PATCH', '/api/tasks/:id'),
    r('POST', '/api/tasks/:id/comments'),
    r('POST', '/api/tasks/:id/dependencies'),
    r('GET', '/api/meetings'),
    r('POST', '/api/meetings'),
    r('POST', '/api/meetings/:id/tasks'),
    r('GET', '/api/email-asks'),
    r('PATCH', '/api/email-asks/:id'),
    r('GET', '/api/arcs'),
    r('POST', '/api/arcs'),
    r('POST', '/api/oracle/email-sync'),
    // Work stage A: the one-time tidy (work-links/backfill.py). Dry run by default on the machine; Citadel decides everything.
    r('POST', '/api/work/backfill-links'),
    // Work stage B: the replayed intake decisions (the classifier's --decide-replay --apply; dry:true first, Citadel decides, one Handled line with Undo)
    r('POST', '/api/work/apply-decisions'),
    // Work stage D: the intake attaches a conversation to its work (or asks), reports what it saw, and reads the state
    r('GET', '/api/work/:key/state'),
    r('POST', '/api/work/attach'),
    r('POST', '/api/work/evidence'),
  ],
  // Wright. project_record, review_citadel, review_watch, steward collectors, enroll_site,
  // steward_citadel; assayer orchestrate
  wright: [
    r('GET', '/api/accords/:id'),
    r('PATCH', '/api/accords/:id'),
    r('PATCH', '/api/accords/:id/status'),
    r('GET', '/api/wares'),
    r('GET', '/api/tasks'),
    r('POST', '/api/tasks'),
    r('POST', '/api/tasks/:id/comments'),
    r('GET', '/api/projects'),
    r('GET', '/api/projects/:id'),
    r('GET', '/api/projects/:id/team'),
    r('GET', '/api/sites'),
    r('GET', '/api/sites/:id'),
    r('GET', '/api/clients/:id'),
    r('GET', '/api/clients/:id/contacts'),
  ],
  // Clarity. oracle/clarity/calendar-sync.py, session-sweep.py
  clarity: [
    r('POST', '/api/oracle/calendar-sync'),
    r('POST', '/api/session-tasks'),
  ],
  // Bast (worker). citadel-worker session (SKILL.md routes), spawn-gate.py, model-policy.py
  bast: [
    r('GET', '/api/auth/me'),
    // Work stage D: the worker's spawn gate reads a task's state (a live session link means keep off), and its ledger reports evidence
    r('GET', '/api/work/:key/state'),
    r('GET', '/api/work/task/:id/state'),
    r('POST', '/api/work/evidence'),
    r('GET', '/api/tasks'),
    r('GET', '/api/tasks/:id'),
    r('PATCH', '/api/tasks/:id'),
    r('GET', '/api/tasks/:id/comments'),
    // Card questions: read, so a session knows whether Mike answered (never a triage card). Never answer.
    r('GET', '/api/tasks/:id/questions'),
    // Questions we sent a client (Mike, 2026-11-19, the email loop): inbound/sent_questions.py logs each one on the card it serves with the
    // cards waiting on it, marks a drafted nudge, and lists the open ones. Asking is open; answering stays Mike's, the chat's and Dox's.
    r('POST', '/api/tasks/:id/questions'),
    r('PATCH', '/api/tasks/:id/questions/:qid'),
    r('POST', '/api/tasks/:id/questions/:qid/blocks'),
    r('DELETE', '/api/tasks/:id/questions/:qid/blocks'),
    r('GET', '/api/questions'),
    // Report pages (Mike, 2026-11-25: "My tap is still my answer"): mike_report.py mints the signed one-time answer links its buttons carry.
    r('POST', '/api/tasks/:id/questions/:qid/links'),
    // Secret drop (task 0f36c806): ~/.claude/tools/secret-drop mints a one-time link Mike pastes a key into, collects the ciphertext, says stored.
    r('POST', '/api/secret-drops'),
    r('GET', '/api/secret-drops/:id'),
    r('POST', '/api/secret-drops/:id/result'),
    r('GET', '/api/contacts/resolve'),
    r('GET', '/api/projects'),
    // The plan of a card: read only (after release; a Triage card's plan is the owner's, the chat's and Dox's)
    r('GET', '/api/tasks/:id/plan'),
    r('POST', '/api/tasks/:id/comments'),
    r('POST', '/api/tasks/:id/live'),
    r('POST', '/api/tasks/:id/staged'),
    r('POST', '/api/tasks/:id/approval-link'),
    r('POST', '/api/tasks/:id/dependencies'),
    r('GET', '/api/projects/:id'),
    r('GET', '/api/notifications'),
    r('POST', '/api/notifications/mark-all-read'),
    r('POST', '/api/time-entries'),
    // Fleet wave B, added after wave A landed: routes the Bast-key tools call. Admin-only decision
    // routes (confirm, reject, retract, supersede, import) and the sat/ admin surfaces (stand-ins,
    // away-windows, checklists, site-kpis, price-review/open) are deliberately NOT here.
    // citadel-claims/claim.py (item 3)
    r('GET', '/api/tasks/:id/claim'),
    r('POST', '/api/tasks/:id/claim'),
    r('POST', '/api/tasks/:id/claim/renew'),
    r('POST', '/api/tasks/:id/claim/release'),
    r('POST', '/api/tasks/claims/renew-holder'),
    r('POST', '/api/tasks/claims/release-holder'),
    // fleet-send/send_guard.py (item 4)
    r('POST', '/api/sends/recheck'),
    // decisions/decisions_api.py reads and capture writes (item 2); never the admin routes
    r('GET', '/api/decisions'),
    r('POST', '/api/decisions'),
    r('GET', '/api/decisions/in-scope'),
    r('GET', '/api/decisions/:id'),
    r('POST', '/api/decisions/:id/sources'),
    r('POST', '/api/decisions/:id/links'),
    // decisions/capture.py reads the meeting a decision is captured from (never /api/meetings/incomplete)
    r('GET', '/api/meetings/:id'),
    // engagement-owner/owner_pass.py (item 1) and the receipts read (item 5)
    r('GET', '/api/engagement-briefs/:id'),
    r('GET', '/api/engagement-briefs/:id/tasks'),
    r('POST', '/api/engagement-briefs/:id/passes'),
    r('PATCH', '/api/engagement-passes/:id'),
    r('GET', '/api/tasks/:id/receipts'),
    r('GET', '/api/waits'),
    r('GET', '/api/charters/:id'),
    r('GET', '/api/clients'),
    // Waiting on someone (task 23cd54cf): the mark, the email lane that closes a card on the person's yes, and the follow-up job
    r('GET', '/api/tasks/waiting'),
    r('GET', '/api/tasks/:id/waiting'),
    r('PUT', '/api/tasks/:id/waiting'),
    r('PATCH', '/api/tasks/:id/waiting'),
    r('DELETE', '/api/tasks/:id/waiting'),
    // Quest Board pool (task 792d7a14; spec 4.2): the weekly finisher hunt reads the pool and adds entries; an entry is retired by PATCH, never deleted
    r('GET', '/api/quest-board/pool'),
    r('POST', '/api/quest-board/pool'),
    r('PATCH', '/api/quest-board/pool/:id'),
    // Quest Board (task 95cfe4ed; spec 4.2): the board list, its actions and the tile numbers. The act route refuses a lane key
    // any action but drop, talked and flag_emergency (Mike's taps are his own session's).
    r('GET', '/api/quest-board'),
    r('PUT', '/api/quest-board/today'),
    r('POST', '/api/quest-board/items'),
    r('POST', '/api/quest-board/reorder'),
    r('PATCH', '/api/quest-board/items/:id'),
    r('POST', '/api/quest-board/items/:id/act'),
    r('GET', '/api/quest-board/skips'),
    r('GET', '/api/quest-board/summary'),
    // Priority rework (project 76f2a754; spec 9.0): Mike's lines, built from live reads (task 74d489ab)
    r('GET', '/api/priority/lines'),
    // Runs: the stored morning build, the day's one source, and the at-once compare (task 6f6fe575; spec 9.2 to 9.4)
    r('POST', '/api/priority/runs'),
    r('GET', '/api/priority/runs'),
    r('PATCH', '/api/priority/runs/:id'),
    r('GET', '/api/priority/today'),
    r('GET', '/api/priority/rank'),
    // Dashboard version C, the hub (project af34bcb1; task 7dd16cd6; spec 5.0): the screen's reads, the report feed and Dox's handoffs.
    // Mike's taps (not-now, wrong, undo, today, groups) are his own session's, or the front session's on his word: never this lane.
    r('GET', '/api/hub'),
    r('GET', '/api/hub/containers/:key'),
    r('GET', '/api/hub/list/:kind'),
    r('POST', '/api/hub/new'),
    r('GET', '/api/hub/handoffs'),
    r('PATCH', '/api/hub/handoffs/:id'),
    // The switch (spec 8.3; task cc3d78d9): the hub becomes Mike's first screen, on his word.
    r('PUT', '/api/hub/home'),
    // Incidents (dashboard version C step 3, task 8ba05a6f; spec 9.1): the mail feed reads them and adds timeline lines and threads;
    // a worker closes one with its tasks.
    r('GET', '/api/incidents'),
    r('GET', '/api/incidents/:id'),
    r('PATCH', '/api/incidents/:id'),
    r('POST', '/api/incidents/:id/events'),
    r('POST', '/api/incidents/:id/threads'),
    // Deals (dashboard version C step 4, task baedf855; spec 9.2): the deal pass reads every open deal, writes a deal's words,
    // price range and three price options, reports its threads' newest message for the follow-up clock, and records the drafted
    // follow-up. Mike's pick of a price is his own session's: no lane carries it.
    r('PATCH', '/api/accords/:id'),
    r('PUT', '/api/accords/:id/price-options'),
    r('GET', '/api/hub/deals'),
    r('POST', '/api/hub/deals/:id/followups'),
    r('PUT', '/api/hub/deals/followups/:waitId/draft'),
    // Money owed (dashboard version C step 5, task 2c5e8ea8; spec 9.3.2): the reminder pass reads what is owed and records the
    // reminder it drafted in Mike's inbox. The day 30 tap is Mike's own session, through the question route: no lane carries it.
    r('GET', '/api/hub/money'),
    r('PUT', '/api/hub/money/drafts/:item_key'),
    // What Mike put on Today and the groups made by hand, read only (task 181b9b49).
    r('GET', '/api/hub/today'),
    r('GET', '/api/hub/groups'),
    // Client and site pictures (project 976f672f, task aacf1257): the image fetcher reads its targets and the icon list,
    // uploads logos and thumbnails, picks icons and records fetch results. A person's choice is refused to it (409 person_choice).
    r('GET', '/api/images/targets'),
    r('GET', '/api/images/icons'),
    r('POST', '/api/images/resolve'),
    r('POST', '/api/images/:type/:id'),
    r('PATCH', '/api/images/:type/:id'),
    // Project order check (task 52884972; spec ~/Documents/projects/project-order-check/work/spec.md 6.1): read the rows, add a missed one,
    // record a check of a project's order (its edges go through the dependencies code), and settle a project's setup rows.
    r('GET', '/api/order-checks'),
    r('POST', '/api/order-checks'),
    r('POST', '/api/order-checks/result'),
    r('POST', '/api/projects/:id/order-checks/setup'),
  ],
  // Audit lane (free-audit campaign). audit-lane/lane_citadel.py
  'audit-lane': [
    r('GET', '/api/users'),
    r('GET', '/api/tasks/:id'),
    r('POST', '/api/tasks'),
    r('PATCH', '/api/tasks/:id'),
    r('POST', '/api/tasks/:id/comments'),
  ],
  // Troubador service user. troubador lib/citadel.py, publish_driver, worker session
  troubador: [
    r('GET', '/api/troubador/work-queue'),
    r('GET', '/api/troubador/calendar'),
    r('POST', '/api/troubador/runs'),
    r('GET', '/api/troubador/runs/:id'),
    r('POST', '/api/troubador/runs/:id/claim'),
    r('POST', '/api/troubador/runs/:id/proposals'),
    r('POST', '/api/troubador/runs/:id/articles'),
    r('POST', '/api/troubador/runs/:id/interview-questions'),
    r('POST', '/api/troubador/runs/:id/interview-complete'),
    r('GET', '/api/troubador/articles/:id'),
    r('PATCH', '/api/troubador/articles/:id'),
    r('POST', '/api/troubador/articles/:id/claim'),
    r('GET', '/api/sites/:id'),
    r('POST', '/api/session-tasks'),
    r('GET', '/api/docs'),
  ],
  // Oracle bot. oracle_common (heartbeats, oracle-event), oracle-dispatch, the classifier's
  // triage-stats call, citadel-projects/next-step-refresh.py
  oracle: [
    r('POST', '/api/oracle/ingest'),
    r('GET', '/api/arcs'),
    r('GET', '/api/oracle/commands'),
    r('PATCH', '/api/oracle/commands/:id'),
    r('POST', '/api/oracle/triage-stats'),
    r('GET', '/api/oracle/projects'),
    r('GET', '/api/oracle/projects/refresh-requests'),
    r('PUT', '/api/oracle/projects/:id/next-step/write'),
    r('GET', '/api/tasks'),
    r('GET', '/api/tasks/:id/comments'),
    r('GET', '/api/projects/:id/notes'),
    r('GET', '/api/email-asks'),
    // Work stage D: sessions attach to the work they ran in, report evidence, and read the state
    r('GET', '/api/work/:key/state'),
    r('POST', '/api/work/attach'),
    r('POST', '/api/work/evidence'),
    // Work stage E: the session hooks (open, tick, close) read the index, link and report proof; the owner's yes closes or tracks work
    r('GET', '/api/oracle/work-index'),
    r('POST', '/api/oracle/sessions/:id/links'),
    r('POST', '/api/oracle/sessions/:id/evidence'),
    r('POST', '/api/oracle/sessions/:id/close-task'),
    r('POST', '/api/oracle/sessions/:id/track'),
    r('POST', '/api/oracle/sessions/stale-asks'),
    // Work stage F: the two clocks (the session hooks post Mike's estimated active time and Bast's working time; work_clock only, never a time entry)
    r('POST', '/api/oracle/clocks'),
  ],
  // Designer Portal daemon (design D2, 7.3). Service user designer-worker@indelible.bot; exactly these 14.
  'design-worker': [
    r('GET', '/api/design/worker/inbox'),
    r('POST', '/api/design/worker/heartbeat'),
    r('GET', '/api/design/worker/sessions'),
    r('GET', '/api/design/worker/sessions/:id'),
    r('GET', '/api/design/worker/sessions/:id/assets/:assetId'),
    r('PATCH', '/api/design/worker/sessions/:id'),
    r('POST', '/api/design/worker/sessions/:id/events'),
    r('POST', '/api/design/worker/sessions/:id/changes'),
    r('PATCH', '/api/design/worker/changes/:id'),
    r('POST', '/api/design/worker/sessions/:id/assets'),
    r('PATCH', '/api/design/worker/pins/:id'),
    r('POST', '/api/design/worker/sessions/:id/scope-flags'),
    r('PATCH', '/api/design/worker/commands/:id'),
    r('PATCH', '/api/design/worker/publishes/:id'),
    // Portal v2 (SPEC 5.1): what the worker may read of its own session's track, and the one write. No sign, no revise.
    r('GET', '/api/design/worker/sessions/:id/context'),
    r('PATCH', '/api/design/worker/sessions/:id/art-direction'),
    r('GET', '/api/design/worker/sessions/:id/track-assets/:assetId'),
  ],
  // Designer Portal v2 Bast runner (SPEC 6.1a). Minted for the Bast user, always enforced; exactly these 14, all under
  // /api/design/runner/. Every :param sits in a folder that holds only its [id] segment, so PARAM_EXCEPT needs no entry.
  'design-track': [
    r('GET', '/api/design/runner/candidates'),
    r('POST', '/api/design/runner/tracks'),
    r('GET', '/api/design/runner/tracks/:id'),
    r('POST', '/api/design/runner/claims'),
    r('PATCH', '/api/design/runner/jobs/:id'),
    r('POST', '/api/design/runner/jobs/:id/client-email'), // W6.1 F7: one client brief email per signed version
    r('POST', '/api/design/runner/tracks/:id/assets'),
    r('GET', '/api/design/runner/tracks/:id/assets/:assetId'),
    r('PATCH', '/api/design/runner/tracks/:id/assets/:assetId'),
    r('POST', '/api/design/runner/tracks/:id/references'),
    r('PATCH', '/api/design/runner/references/:id'),
    r('POST', '/api/design/runner/tracks/:id/briefs'),
    r('POST', '/api/design/runner/tracks/:id/adopt'),
    r('POST', '/api/design/runner/tracks/:id/imports'),
  ],
  // Designer Portal v2 intake (SPEC 8.1, W0.4). Minted for the Bast user, always enforced; exactly these 3. The :id of the
  // clients route reuses the existing `bulk` exception; /api/design-notes holds only its [id] segment.
  'design-notes': [
    r('POST', '/api/clients/:id/design-notes'),
    r('GET', '/api/clients/:id/design-notes'),
    r('PATCH', '/api/design-notes/:id'),
  ],
  // Bast chat daemon (Mike's home screen panel; implementation/plans/bast-chat.md 2.1 and 3 T3). Bast user,
  // always enforced. Exactly these 90 method+path entries (the worker conversation route is GET and PATCH; v2 adds the ops route; home Slice 2a adds the keeper's GET and POST, 2b the summaries' two, 4a the owed route's two, 4d its bookings route's two, 6a the home-watch route's two, 6b the ack route's one, 6c the scan result route's one, 7a the learn route's two, 9a the sent-mail reconciler's three: its context GET, its candidates POST and its dry-or-real POST, which write internal notes on his own tasks as Bast and make cards; nothing is sent, no time entry is ever created, no task status changes; chat reads add the sends listing's one GET: what the courier sent or queued, no bodies, no addresses).
  // No DELETE except one: DELETE /api/retainer-months/:id/items/:itemId, which removes one plan line from a retainer month (and nothing else). No comment write, no dependencies, no email-asks PATCH, no outbox (the courier's own routes; the sends listing below is the chat's own read-only view of it), no decisions, no
  // api-keys, no admin, no home routes. Routes alone are not enough here: the task POST and PATCH bodies are
  // narrowed for this lane by lib/bast-chat/task-filter.ts (plan task C4).
  'bast-chat': [
    // The daemon's own worker routes (requireChatWorker)
    r('GET', '/api/bast-chat/worker/inbox'),
    r('POST', '/api/bast-chat/worker/heartbeat'),
    r('GET', '/api/bast-chat/worker/conversations/:id'),
    r('PATCH', '/api/bast-chat/worker/conversations/:id'),
    r('POST', '/api/bast-chat/worker/conversations/:id/events'),
    // Redact one stored turn (the owner pasted connection details); the text becomes "[connection info received]"
    r('POST', '/api/bast-chat/worker/conversations/:id/redact'),
    r('POST', '/api/bast-chat/worker/actions'),
    r('GET', '/api/bast-chat/worker/today'),
    // v2 (specs/bast-chat-v2-plan.md 2.2 and 4.4): one narrow route for every named op that is not a task PATCH
    r('POST', '/api/bast-chat/worker/ops'),
    // Home screen Slice 2a: the nightly keeper (GET is the dry run, POST the real run; the crontab wrapper only)
    r('GET', '/api/bast-chat/worker/home-keeper'),
    r('POST', '/api/bast-chat/worker/home-keeper'),
    // Slice 2b: the keeper's card summaries (GET lists the long cards, POST saves Bast's short versions)
    r('GET', '/api/bast-chat/worker/home-keeper/summaries'),
    r('POST', '/api/bast-chat/worker/home-keeper/summaries'),
    // Slice 7a: the weekly measures and the approval-speed guard (GET is the dry run, POST the real run; a report: home_measures, the learn run row and keeper lines only)
    r('GET', '/api/bast-chat/worker/home-keeper/learn'),
    r('POST', '/api/bast-chat/worker/home-keeper/learn'),
    // Approval sweep (owner rule 2026-11-18): GET is the dry run, POST the real run; approves finished internal bot tasks nobody touched for 3 days
    r('GET', '/api/bast-chat/worker/home-keeper/approve-sweep'),
    r('POST', '/api/bast-chat/worker/home-keeper/approve-sweep'),
    // Slice 4a: owed replies (GET is the drafting queue and the dry run, POST saves the machine's results; home tables only, nothing is sent)
    r('GET', '/api/bast-chat/worker/owed'),
    r('POST', '/api/bast-chat/worker/owed'),
    // Slice 4d: "Book 30 minutes" (GET is the dry run, POST saves what the machine did; home_owed_thread booking columns only, nothing is sent and no attendee is ever invited)
    r('GET', '/api/bast-chat/worker/owed/bookings'),
    r('POST', '/api/bast-chat/worker/owed/bookings'),
    // Slice 6a: the site-down second check (GET is the dry run, POST saves the machine's report; home tables only, nothing is sent)
    r('GET', '/api/bast-chat/worker/home-watch'),
    r('POST', '/api/bast-chat/worker/home-watch'),
    // Slice 6b: the machine acknowledges the Slack lines it posted (home_emergency_watch rows only; nothing is sent from Citadel)
    r('POST', '/api/bast-chat/worker/home-watch/ack'),
    // Slice 6c: the machine's outside scan result for a site it was handed (home_emergency_watch rows and one keeper line only; nothing is sent or requested from Citadel)
    r('POST', '/api/bast-chat/worker/home-watch/scan'),
    // Slice 9a: the sent-mail reconciler (GET is the context, the candidates POST writes nothing, the POST is the dry run with dry:true and the real
    // save without it; internal notes on his own tasks as Bast and home_reconcile rows only. Nothing is sent, drafted or changed in any mailbox, no time entry is created, no task status changes)
    r('GET', '/api/bast-chat/worker/reconcile'),
    r('POST', '/api/bast-chat/worker/reconcile'),
    r('POST', '/api/bast-chat/worker/reconcile/candidates'),
    // Work stage G: the one-time looks-finished sweep (dry:true counts and writes nothing; the real run makes the owner's work_finished_item rows only. It never closes, changes or comments on a task, and sends nothing)
    r('POST', '/api/bast-chat/worker/finished'),
    // Work stage D: the chat reads a piece of work's state and attaches a source to it (Mike's word); the same two routes the plan names
    r('GET', '/api/work/:key/state'),
    r('POST', '/api/work/attach'),
    // Work stage B: what replayed intake decisions would change (writes nothing)
    r('POST', '/api/bast-chat/worker/decision-replay'),
    // Work stage F: the nightly keeper posts the ledger-derived Bast working time (work_clock only; never a time entry)
    r('POST', '/api/oracle/clocks'),
    // Session card: one session waiting on the owner (read only; the owner's own, by external id or row id)
    r('GET', '/api/bast-chat/worker/session-asks/:id'),
    // Chat read: what the courier sent or queued (name and domain only, no bodies; read only)
    r('GET', '/api/bast-chat/worker/sends'),
    // The chat's reads and its two task writes (body-filtered)
    r('GET', '/api/tasks'),
    r('POST', '/api/tasks'),
    r('GET', '/api/tasks/:id'),
    r('PATCH', '/api/tasks/:id'),
    r('GET', '/api/tasks/:id/comments'),
    // Tick, untick or answer one "Done when" item on the owner's word (not on a task a bot holds; the answer is an internal note)
    r('POST', '/api/tasks/:id/checklist'),
    // Card questions: read, ask, edit or withdraw, and record Mike's answer in his own words (the answer comment starts "From Mike, through the chat: ")
    r('GET', '/api/tasks/:id/questions'),
    r('POST', '/api/tasks/:id/questions'),
    r('PATCH', '/api/tasks/:id/questions/:qid'),
    r('POST', '/api/tasks/:id/questions/:qid/answer'),
    // Project questions (asked on the project itself, no card): read, ask, edit or withdraw, and record Mike's answer in his own words
    r('GET', '/api/projects/:id/questions'),
    r('POST', '/api/projects/:id/questions'),
    r('PATCH', '/api/projects/:id/questions/:qid'),
    r('POST', '/api/projects/:id/questions/:qid/answer'),
    // Triage tab: read a Triage card, set its kind and project (PATCH), and draft the project's phases and sitemap before release (PUT shape). Mike's session or this lane only.
    r('GET', '/api/tasks/:id/triage'),
    r('PATCH', '/api/tasks/:id/triage'),
    r('PUT', '/api/tasks/:id/triage/shape'),
    // Item-level sitemap edits on a project in any status but done or cancelled (add, change, drop a page; the portal showing it does not matter)
    r('PATCH', '/api/projects/:id/sitemap'),
    // A project's Dox brief: create it (POST) and change its cadence or mode (PATCH), on the owner's word. The Dox lane itself is refused the PATCH.
    r('POST', '/api/projects/:id/engagement-brief'),
    r('PATCH', '/api/engagement-briefs/:id'),
    // The card's plan: read it, replace a section (PUT) or change one item (PATCH). Mike's words go in as "Mike, typed in chat"; a document's words keep their source.
    r('GET', '/api/tasks/:id/plan'),
    r('PUT', '/api/tasks/:id/plan/:section'),
    r('PATCH', '/api/tasks/:id/plan/:section'),
    r('GET', '/api/projects'),
    r('GET', '/api/projects/:id'),
    r('GET', '/api/oracle/projects'),
    r('GET', '/api/clients'),
    r('GET', '/api/clients/:id'),
    r('GET', '/api/arcs'),
    r('GET', '/api/arcs/:id'),
    r('GET', '/api/waits'),
    r('GET', '/api/email-asks'),
    r('GET', '/api/waiting-on-me'),
    // Initiatives (Mike, 2026-11-26: the chat is the main way he works them): read, create, change any field, add a number, correct a number,
    // record a reading, record a check-in. Attach and detach are one narrow route each (exactly one project or task, link column only), so the
    // project and task PATCH routes stay closed; rock is a narrow milestone route that takes only the quarter and the done line (the full milestone PATCH carries billing).
    r('GET', '/api/initiatives'),
    r('POST', '/api/initiatives'),
    r('GET', '/api/initiatives/:id'),
    r('PATCH', '/api/initiatives/:id'),
    r('POST', '/api/initiatives/:id/numbers'),
    r('PATCH', '/api/initiatives/:id/numbers/:numberId'),
    r('POST', '/api/initiatives/:id/readings'),
    r('POST', '/api/initiatives/:id/check-ins'),
    r('POST', '/api/initiatives/:id/attach'),
    r('POST', '/api/initiatives/:id/detach'),
    r('PATCH', '/api/milestones/:id/rock'),
    // Retainer month plans (Initiatives design.md 3.5, task 0ea026d0: retainer_plan_confirm and retainer_plan_edit): find the month (list for a month, one month, a charter's months),
    // confirm it ("Use this plan"), and add, change or remove one plan line. The one DELETE here removes a single plan line (a retainer month item) and nothing else;
    // routes need role pm or admin and refuse a closed month. :id never collides with /confirm or /items: patterns match whole segments and the path lengths differ.
    r('GET', '/api/retainer-months'),
    r('GET', '/api/retainer-months/:id'),
    r('GET', '/api/charters/:id/retainer-months'),
    r('POST', '/api/retainer-months/:id/confirm'),
    r('POST', '/api/retainer-months/:id/items'),
    r('PATCH', '/api/retainer-months/:id/items/:itemId'),
    r('DELETE', '/api/retainer-months/:id/items/:itemId'),
    // What create-task.py resolves names through
    r('GET', '/api/sites'),
    r('GET', '/api/sops'),
    r('GET', '/api/sops/:id'),
    r('GET', '/api/users'),
    // Project order check (task 52884972; spec 6.1): after the chat adds a card to a project, moves one or abandons one, it reads the owed
    // rows and records the check.
    r('GET', '/api/order-checks'),
    r('POST', '/api/order-checks/result'),
  ],
  // Dox, the office manager (PLAN-dox-office-manager, Addenda 1 to 3). His own user, always enforced. Reads projects, tasks, waits, questions, briefs, the
  // project snapshot, and (for the email loop) clients, contacts, sites, meetings and email asks; sets up the project it holds a brief or a setup card for.
  // Task and project writes are body-filtered by lib/dox/guard.ts: edits of tasks, projects, waits and the sitemap stay bound to the project in play (the
  // x-dox-project header and an open live pass); creates, comments, questions and answers reach any live project (2026-11-19). It can NOT: move anything out
  // of Triage, answer a question on a Triage card or as Mike, delete, make a comment, a question or a task visible to a client, open an approval, send mail,
  // touch a price or billing field, or read a credential.
  dox: [
    // Dashboard version C (task 7dd16cd6; spec 7.3): the handoffs Mike's third Not now or a Wrong made, read and closed in his sweep
    r('GET', '/api/hub/handoffs'),
    r('PATCH', '/api/hub/handoffs/:id'),
    r('GET', '/api/auth/me'),
    r('GET', '/api/users'),
    r('GET', '/api/projects'),
    // A small project for one released card (lib/dox/guard.ts guardDoxProjectCreate: x-dox-card, status ready, internal or the card's client)
    r('POST', '/api/projects'),
    r('GET', '/api/projects/:id'),
    r('GET', '/api/projects/:id/engagement-snapshot'),
    r('POST', '/api/projects/:id/engagement-brief'),
    r('PATCH', '/api/projects/:id'),
    // Sitemap edits on the project in play (live, open pass, x-dox-project): add, change or drop a page, item by item
    r('PATCH', '/api/projects/:id/sitemap'),
    r('GET', '/api/tasks'),
    r('GET', '/api/tasks/:id'),
    r('POST', '/api/tasks'),
    r('PATCH', '/api/tasks/:id'),
    r('GET', '/api/tasks/:id/comments'),
    r('POST', '/api/tasks/:id/comments'),
    r('GET', '/api/tasks/:id/questions'),
    r('POST', '/api/tasks/:id/questions'),
    // Read only: a Triage card with its project block and dates (sorting it stays with Mike and the chat)
    r('GET', '/api/tasks/:id/triage'),
    // The card's plan: read it and write it (a Triage card, or a released card inside the project in play: lib/tasks/plan.ts via guardDoxPlanWrite)
    r('GET', '/api/tasks/:id/plan'),
    r('PUT', '/api/tasks/:id/plan/:section'),
    r('PATCH', '/api/tasks/:id/plan/:section'),
    r('GET', '/api/work/task/:id/state'),
    r('GET', '/api/waits'),
    r('POST', '/api/waits'),
    r('PATCH', '/api/waits/:id'),
    r('GET', '/api/engagement-briefs'),
    r('GET', '/api/engagement-briefs/:id'),
    r('GET', '/api/engagement-briefs/:id/tasks'),
    r('GET', '/api/engagement-briefs/:id/snapshot'),
    r('POST', '/api/engagement-briefs/:id/passes'),
    r('PATCH', '/api/engagement-passes/:id'),
    // The client report fields of a brief only, with a quoted source (lib/dox/guard.ts guardDoxBriefReportPatch); never the sweep cadence or the mode
    r('PATCH', '/api/engagement-briefs/:id'),
    // The project's brief with its client report line (read only)
    r('GET', '/api/projects/:id/engagement-brief'),
    // A card pass: Dox working one released card that has no project (lib/dox/guard.ts requireCardInPlay; x-dox-card names it)
    r('POST', '/api/tasks/:id/card-pass'),
    // The projects that have a next-step refresh queued (an @Dox mention stamps one), and the next-step line for the project in play (lib/dox/guard.ts requireProjectInPlay, checked in the route)
    r('GET', '/api/oracle/projects/refresh-requests'),
    r('PUT', '/api/oracle/projects/:id/next-step/write'),
    // The client email loop (Mike, 2026-11-19: "let's give Dox the power he needs to make this happen"). On ANY live project or a client's standalone task,
    // body-checked in lib/dox/guard.ts: record an answer someone else gave (with its source; never on a Triage card, never Mike's word), or change or
    // withdraw a question; set the kind of a Triage card he filed (POST /api/tasks with status triage files it; guardDoxTriagePatch narrows this);
    // link a meeting to a project it covered. Task creates and comments above reach any live project and standalone client tasks (guardDoxTaskCreate,
    // guardDoxTaskWrite), which is also the hand-off to the change-request lane: a standalone task on the client's site, assigned to Bast.
    r('POST', '/api/tasks/:id/questions/:qid/answer'),
    r('PATCH', '/api/tasks/:id/questions/:qid'),
    // Project questions (Mike, 2026-11-23): a question whose answer decides which cards get made goes on the project itself, on a live project
    r('GET', '/api/projects/:id/questions'),
    r('POST', '/api/projects/:id/questions'),
    r('PATCH', '/api/projects/:id/questions/:qid'),
    r('POST', '/api/projects/:id/questions/:qid/answer'),
    r('PATCH', '/api/tasks/:id/triage'),
    r('POST', '/api/meetings/:id/projects'),
    // Reads for routing an email to its project: contacts, clients, sites, meetings and email asks. Every secret key is removed from these answers
    // for the Dox lane (lib/dox/guard.ts redactForDox: the staging password, portal tokens), so no credential reaches him through a read.
    r('GET', '/api/contacts/resolve'),
    r('GET', '/api/clients'),
    r('GET', '/api/clients/:id'),
    r('GET', '/api/clients/:id/contacts'),
    // The billing test on a client's answer or addition (Mike, 2026-11-19, on comparing it against the SOW page list or "the retainer's monthly
    // hours"): the month's retainer hours, minutes used and projected. Hours only: the read carries no rate and no amount. Read only.
    r('GET', '/api/clients/:id/retainer'),
    r('GET', '/api/sites'),
    r('GET', '/api/sites/:id'),
    r('GET', '/api/meetings'),
    r('GET', '/api/meetings/:id'),
    r('GET', '/api/email-asks'),
    // Project order check (task 52884972; spec ~/Documents/projects/project-order-check/work/spec.md 6.1): read the rows, add a missed one,
    // record a check (on a pass of the row's project only, lib/dox/guard.ts guardDoxOrderCheck) of a project's order (its edges go through the dependencies code), and settle a project's setup rows.
    r('GET', '/api/order-checks'),
    r('POST', '/api/order-checks'),
    r('POST', '/api/order-checks/result'),
    r('POST', '/api/projects/:id/order-checks/setup'),
  ],
  // Triage desk (PLAN-triage-investigations decision 5). Bast user, always enforced. A session reads a task, its comments and questions, the /triage card and the card's
  // conversation; edits a Triage card (kind, project link, dates, shape); asks, edits (its own) and withdraws questions; adds internal comments; marks looks-done.
  // lib/triage-desk/guard.ts narrows each write. It can NOT: release, drop or close a card (no status change), answer a question, call chat ops, send, delete,
  // change what a client reads on a client-visible task, or touch a task that is not in Triage beyond reading it and commenting. GET /api/projects is here only so
  // a session can find the project id it links a card to.
  'triage-desk': [
    r('GET', '/api/auth/me'),
    r('GET', '/api/tasks/:id'),
    r('PATCH', '/api/tasks/:id'),
    r('GET', '/api/tasks/:id/comments'),
    r('POST', '/api/tasks/:id/comments'),
    r('GET', '/api/tasks/:id/questions'),
    r('POST', '/api/tasks/:id/questions'),
    r('PATCH', '/api/tasks/:id/questions/:qid'),
    r('GET', '/api/tasks/:id/triage'),
    r('PATCH', '/api/tasks/:id/triage'),
    r('PUT', '/api/tasks/:id/triage/shape'),
    r('GET', '/api/tasks/:id/conversation'),
    r('GET', '/api/projects'),
  ],
  // Front session (project "Front session for Bast", 1e374bad; Mike, 2026-11-24: "The bast session will need to be able to release triage cards").
  // Bast user, always enforced. One route: release a Triage card, and only on Mike's clear yes to the question it asked with the card's why in it,
  // which Citadel checks and records on the card (lib/front-session/release.ts, lib/tasks/release-yes.ts). Everything else from this key is refused; the session files cards with Mike's own key.
  // Its second route records Mike's words on a card as an internal comment that notifies nobody (lib/front-session/comment.ts; Mike, 2026-11-24:
  // "every time you attach a comment from me on a card I get a slack notification. Would love for that to stop.").
  // Its third: answer a card's question with Mike's words (lib/tasks/questions.ts; the comment starts "From Mike, through the front session: "),
  // reading the card's questions first for the version it answers (Mike, 2026-11-24: "fix that issue in Citadel so we can answer questions from here").
  // Its fourth: sort a Triage card, its kind and project link only (app/api/tasks/[id]/triage/route.ts), so a card it files or releases is never
  // stuck unsorted (Mike, 2026-11-24: "The whole point of this chat is that we can triage and release things."). It still cannot drop a card.
  // Its fifth: read one Triage card (GET /api/tasks/:id/triage), deal prices stripped, for the why and release_version it shows Mike before asking.
  'front-session': [
    r('POST', '/api/tasks/:id/triage/release'),
    r('PATCH', '/api/tasks/:id/triage'),
    // Its fifth: read one Triage card, for its why and release_version, so it can show Mike the why and ask "Should I release it?" (task b6ba58b0).
    r('GET', '/api/tasks/:id/triage'),
    r('POST', '/api/tasks/:id/comments'),
    r('GET', '/api/tasks/:id/questions'),
    r('POST', '/api/tasks/:id/questions/:qid/answer'),
    // Quest Board pool, read only (task 792d7a14; spec 3.11): the finishers and celebrations the board draws from
    r('GET', '/api/quest-board/pool'),
    // Quest Board (task 95cfe4ed; spec 4.2): the board list, its actions and the tile numbers. The act route refuses a lane key
    // any action but drop, talked and flag_emergency (Mike's taps are his own session's).
    r('GET', '/api/quest-board'),
    r('PUT', '/api/quest-board/today'),
    r('POST', '/api/quest-board/items'),
    r('POST', '/api/quest-board/reorder'),
    r('PATCH', '/api/quest-board/items/:id'),
    r('POST', '/api/quest-board/items/:id/act'),
    r('GET', '/api/quest-board/skips'),
    r('GET', '/api/quest-board/summary'),
    // Priority rework (project 76f2a754; spec 9.0): Mike's lines, built from live reads (task 74d489ab)
    r('GET', '/api/priority/lines'),
    // Runs: the stored morning build, the day's one source, and the at-once compare (task 6f6fe575; spec 9.2 to 9.4)
    r('POST', '/api/priority/runs'),
    r('GET', '/api/priority/runs'),
    r('PATCH', '/api/priority/runs/:id'),
    r('GET', '/api/priority/today'),
    r('GET', '/api/priority/rank'),
    // Dashboard version C, the hub (task 7dd16cd6; spec 5.0): the screen's reads only
    r('GET', '/api/hub'),
    r('GET', '/api/hub/containers/:key'),
    r('GET', '/api/hub/list/:kind'),
    // Incidents (task 8ba05a6f; spec 9.1): reads only
    r('GET', '/api/incidents'),
    r('GET', '/api/incidents/:id'),
    // Deals (task baedf855; spec 9.2): the feed, read only
    r('GET', '/api/hub/deals'),
    // Money owed (task 2c5e8ea8; spec 9.3): the feed, read only
    r('GET', '/api/hub/money'),
    // The hub changed on Mike's word in chat (task 181b9b49; Mike, front session 2026-12-18: "The dashboard must absolutely be
    // able to be changed from chat. This chat is my main operational lifeline."): put a card on Today and take it off, Not now,
    // This shouldn't be here, undo, and groups made by hand. Every one of these routes refuses this key without his exact words.
    r('POST', '/api/hub/not-now'),
    r('POST', '/api/hub/wrong'),
    r('POST', '/api/hub/undo'),
    r('GET', '/api/hub/today'),
    r('POST', '/api/hub/today'),
    r('POST', '/api/hub/today/off'),
    r('GET', '/api/hub/groups'),
    r('POST', '/api/hub/groups'),
    r('PATCH', '/api/hub/groups/:id'),
    // The API docs, read only, so the front session checks a route there before a call it has not made (task 5f3f6eab;
    // Mike, front session 2026-12-07: the front session should check /api/docs before any call it has not made)
    r('GET', '/api/docs'),
    // Email asks (task 9f587bd6; Mike, front session 2026-12-07: "Ash DOES NOT NEED A REPLY ON THAT EMAIL. Close the task please."):
    // find the ask behind a thread link, and close it as handled or dismissed on Mike's word. The PATCH route takes only a
    // closing state from this key, records the close as Mike's, and refuses an ask whose task is security-tagged.
    r('GET', '/api/email-asks'),
    r('PATCH', '/api/email-asks/:id'),
    // Project order check (task 52884972; spec 6.1): after the session adds a card to a project or takes one off, it reads the owed rows,
    // records the check, and settles a project's setup rows.
    r('GET', '/api/order-checks'),
    r('POST', '/api/order-checks/result'),
    r('POST', '/api/projects/:id/order-checks/setup'),
  ],
  // Content feed (task c68ba92d; spec implementation/plans/content-pipeline-screen.md 6.6): the machine pipelines' helper
  // (~/.claude/tools/content-feed/report.py) reports a piece's stage, fault or end. Bast user, always enforced, this route only.
  'content-feed': [r('POST', '/api/content-pipeline/report')],
};

export function isLane(name: string): name is Lane {
  return (LANES as readonly string[]).includes(name);
}

/** Every `lane:<name>` scope on a key, known or not (an unknown name allows nothing). */
export function laneScopesOf(scopes: readonly string[] | null | undefined): string[] {
  return (scopes ?? [])
    .filter((s) => s.startsWith(LANE_SCOPE_PREFIX))
    .map((s) => s.slice(LANE_SCOPE_PREFIX.length));
}

export function normalizePath(pathname: string): string {
  const p = pathname.split('?')[0].split('#')[0];
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

/** Static sibling segments a `:param` must not stand in for (Next routes those to their own file). */
const PARAM_EXCEPT: Record<string, readonly string[]> = {
  '/api/clients/:id': ['bulk'],
  '/api/decisions/:id': ['import', 'in-scope'],
  '/api/hub/deals/:id': ['followups'],
  '/api/images/:type': ['icons', 'resolve', 'targets'],
  '/api/initiatives/:id': ['board'],
  '/api/meetings/:id': ['incomplete'],
  '/api/oracle/projects/:id': ['nudge-draft', 'refresh', 'refresh-requests'],
  '/api/oracle/sessions/:id': ['stale-asks'],
  '/api/projects/:id': ['wizard'],
  '/api/quest-board/pool/:id': ['pick'],
  '/api/sites/:id': ['bulk'],
  '/api/sops/:id': ['bulk', 'tags'],
  '/api/tasks/:id': ['bulk', 'claims', 'needs-mike-sweep', 'unblock-sweep', 'waiting'],
  '/api/waits/:id': ['events', 'mine', 'sweep'],
  '/api/work/:key': ['apply-decisions', 'attach', 'backfill-links', 'evidence', 'task'],
};

export function paramExceptions(prefix: string): readonly string[] {
  return PARAM_EXCEPT[prefix] ?? [];
}

export function patternMatches(pattern: string, pathname: string): boolean {
  const want = pattern.split('/');
  const got = normalizePath(pathname).split('/');
  if (want.length !== got.length) return false;
  for (let i = 0; i < want.length; i++) {
    const w = want[i];
    const g = got[i];
    if (w.startsWith(':')) {
      if (!g) return false;
      const prefix = want.slice(0, i + 1).join('/');
      const except = PARAM_EXCEPT[prefix];
      if (except && except.includes(g)) return false;
      continue;
    }
    if (w !== g) return false;
  }
  return true;
}

export function laneAllows(lane: string, method: string, pathname: string): boolean {
  if (!isLane(lane)) return false;
  const m = method.toUpperCase();
  return LANE_ROUTES[lane].some((rt) => rt.method === m && patternMatches(rt.pattern, pathname));
}

export interface RouteHeader {
  method: string;
  path: string;
}

/** Parse "<METHOD> <pathname>" as written by proxy.ts. Anything else is null. */
export function parseRouteHeader(value: string | null | undefined): RouteHeader | null {
  if (!value) return null;
  const i = value.indexOf(' ');
  if (i <= 0) return null;
  const method = value.slice(0, i).toUpperCase();
  const path = value.slice(i + 1);
  if (!/^[A-Z]+$/.test(method) || !path.startsWith('/')) return null;
  return { method, path };
}
