import type { ApiEndpoint, ParamDef } from './index';

/**
 * Dashboard version C, "the hub" (project af34bcb1; task 7dd16cd6; spec ~/Documents/projects/dashboard-version-c/work/architecture.md,
 * section 5). Mike's new dashboard beside the current board. Reads: his session, the front-session lane, the bast lane. His taps
 * (not-now, wrong, undo, today, groups): his session, or the front session on his word with his words; another lane key gets 403. Every other caller gets 404 not_found. Every answer is no-store.
 */

const container = {
  key: 'string (c:incident:site:<uuid> | c:deal:unit:<unit key> | c:project:<uuid> | c:client:<uuid> | c:person:<person key> | c:item:<ref> | c:group:<uuid> | c:admin | c:emails | c:money)',
  kind: 'incident|deal|project|client|person|item|admin|emails|money|group',
  pinned: 'boolean (absent unless Mike put it on Today)',
  today_place: 'number (its place on Today, 1 at the top; absent off Today)',
  title: 'string',
  client: { id: 'uuid', name: 'string' },
  internal: 'boolean',
  mark: { logo_url: 'string|null', logo_dark_url: 'string|null', monogram: 'string|null', icon: 'string (a kind)' },
  order: 'number|null (the smallest run position among its units)',
  group: 'now|today|counted|null',
  status: { word: 'string', shape: 'go|wait|stuck|down|plain' },
  move: { text: 'string', minutes: 'number|null', ref: 'string' },
  inside: { tasks: 'number', questions: 'number', emails: 'number' },
  done: { done: 'number', total: 'number' },
  quiet_since: 'string|null ("Nov 26", only past 7 quiet days)',
  date: { at: 'ISO-8601', label: 'string', source: 'string' },
  person_waiting: 'string|null',
  new_count: 'number',
  item_refs: ['string'],
  citadel_url: 'string|null',
  unit_keys: ['string'],
};

const hubKeyNote =
  'A key is an item ref (task:<uuid>, question:<uuid>, thread:<account>:<thread id>, site:<uuid>, note:<uuid>, report:<slug>) or a card key (c:...). Anything else is 400 invalid.';

const WORDS: ParamDef = { name: 'words', type: 'string', required: false, description: "Mike's exact words, at most 2000 characters. Required from the front session (400 words_required); recorded on the event" };

export const hubEndpoints: ApiEndpoint[] = [
  {
    path: '/api/hub/stamp',
    group: 'hub',
    methods: [
      {
        method: 'GET',
        summary: 'When Mike\'s hub last changed by a hand: the newest hub event (a tap, or a change from chat on his word). His open screen asks every 3 seconds and reads the whole hub again only when it moves (task 181b9b49). Owner session (the screen); no lane key carries it.',
        auth: 'required',
        responseExample: { stamp: 'string|null (ISO-8601:uuid)' },
      },
    ],
  },
  {
    path: '/api/hub/today',
    group: 'hub',
    methods: [
      {
        method: 'GET',
        summary: 'The cards Mike put on Today for today (task 181b9b49), each with the card it shows as, whether it shows and its place. Owner session, front session, bast lane.',
        auth: 'required',
        responseExample: { pins: [{ key: 'string', place: 'number', card_key: 'string', shown: 'boolean', group: 'now|today|counted|null (a site that is down stays under now)', today_place: 'number|null', words: 'string|null', by: 'string', at: 'ISO-8601' }], read_at: 'ISO-8601' },
      },
      {
        method: 'POST',
        summary: 'Put a card on Today for today at a place, whatever the morning run ranked (task 181b9b49). An item puts the card that holds it there, or a card of its own. A Not now or Wrong on the key is lifted. Mike\'s session, or the front session on his word with his exact words.',
        auth: 'required',
        bodySchema: [
          { name: 'key', type: 'string', required: true, description: hubKeyNote },
          { name: 'place', type: 'number', required: false, description: '1 (the top) to 50; none is the end' },
          WORDS,
        ],
        responseExample: { key: 'string', place: 'number', event_id: 'uuid' },
        responseNotes: '201. The front session without words gets 400 words_required; any other lane key 403 owner_only; any other caller 404 not_found.',
      },
    ],
  },
  {
    path: '/api/hub/today/off',
    group: 'hub',
    methods: [
      {
        method: 'POST',
        summary: 'Take a card Mike put on Today off it (task 181b9b49): the key he pinned, or the card it shows as. Mike\'s session, or the front session on his word with his exact words.',
        auth: 'required',
        bodySchema: [{ name: 'key', type: 'string', required: true, description: hubKeyNote }, WORDS],
        responseExample: { removed: ['string'], event_ids: ['uuid'] },
        responseNotes: '404 not_pinned when nothing was put on Today under that key: a card the morning run chose is put off with Not now.',
      },
    ],
  },
  {
    path: '/api/hub/groups',
    group: 'hub',
    methods: [
      {
        method: 'GET',
        summary: 'The open groups made by hand (task 181b9b49). Owner session, front session, bast lane.',
        auth: 'required',
        responseExample: { groups: [{ id: 'uuid', key: 'c:group:<uuid>', title: 'string', refs: ['string'], words: 'string|null', by: 'string', at: 'ISO-8601' }] },
      },
      {
        method: 'POST',
        summary: 'Make a group: the items named leave the cards they would join and show inside one card with this title, key c:group:<id> (task 181b9b49). An item in another group moves here. Mike\'s session, or the front session on his word with his exact words.',
        auth: 'required',
        bodySchema: [
          { name: 'title', type: 'string', required: true, description: '1 to 200 characters' },
          { name: 'refs', type: 'string[]', required: true, description: '1 to 50 item refs (task:, question:, thread:, site:, note:, report:); no card keys' },
          WORDS,
        ],
        responseExample: { id: 'uuid', key: 'string', title: 'string', refs: ['string'], closed: 'boolean', event_id: 'uuid' },
      },
    ],
  },
  {
    path: '/api/hub/groups/[id]',
    group: 'hub',
    methods: [
      {
        method: 'PATCH',
        summary: 'Rename a group made by hand, add items, take items out, or close it so its items go back to their own cards (task 181b9b49). Mike\'s session, or the front session on his word with his exact words.',
        auth: 'required',
        bodySchema: [
          { name: 'title', type: 'string', required: false, description: '1 to 200 characters' },
          { name: 'add', type: 'string[]', required: false, description: 'item refs to add (taken out of any other group)' },
          { name: 'remove', type: 'string[]', required: false, description: 'item refs to take out' },
          { name: 'close', type: 'boolean', required: false, description: 'true closes the group' },
          WORDS,
        ],
        responseExample: { id: 'uuid', key: 'string', title: 'string', refs: ['string'], closed: 'boolean', event_id: 'uuid' },
        responseNotes: '404 not_found for no such group; 409 closed for a closed one; 400 empty_group when the change would leave it empty.',
      },
    ],
  },
  {
    path: '/api/hub',
    group: 'hub',
    methods: [
      {
        method: 'GET',
        summary:
          'Mike\'s new dashboard in one read: today\'s stored morning run grouped into cards (incident under now, up to five today picks, the rest counted per kind), the count cards, the rest line and the New spot. It never ranks. Owner session, front session, bast lane.',
        auth: 'required',
        responseExample: {
          run: { id: 'uuid', date: 'YYYY-MM-DD', built_at: 'ISO-8601', ruleset: 'string' },
          read_at: 'ISO-8601',
          timezone: 'string',
          counts: [{ key: 'ready_to_invoice|owed|sales|projects|agents', label: 'string', figure: 'string', line: 'string|null', href: 'string|null', failed: 'boolean' }],
          containers: [container],
          counted: [{ key: 'deal|clientproject|client|own|emails|money|admin', icon: 'string', internal: 'boolean', label: 'string', count: 'number' }],
          rest: { waiting_on_others: 'number', moving_without_you: 'number', held_for_admin_day: 'number', put_off: 'number' },
          fresh: [{ ref: 'string', kind: 'task|question|report|arrival', title: 'string', container_key: 'string|null', url: 'string|null', when: 'ISO-8601' }],
          fresh_more: 'number',
          next_day_label: 'string ("Fri, Dec 18")',
        },
        responseNotes: 'run is null when no morning run was built today: then no card has an order. A count card whose read failed says "could not read" with failed true. 404 not_found for any other caller.',
      },
    ],
  },
  {
    path: '/api/hub/containers/:key',
    group: 'hub',
    methods: [
      {
        method: 'GET',
        summary: 'One card\'s inner screen: its items and sections. For c:project:<uuid> the my-work view: his ready tasks, open questions and emails on the project, also those not in the run. The key is URL encoded. Owner session, front session, bast lane.',
        auth: 'required',
        responseExample: {
          container,
          items: [{ ref: 'string', type: 'task|question|email|report|note', title: 'string', detail: 'string|null', minutes: 'number|null', client: 'string|null', project: 'string|null', from: 'string|null (a name, never an address)', received: 'string|null', options: [{ id: 'string', label: 'string' }], answer_route: 'string|null', answer_version: 'string|null', thread_url: 'string|null', citadel_url: 'string|null', task_id: 'uuid|null', bumps: 'number', date: 'object|null', draft_ready: 'boolean', is_new: 'boolean' }],
          sections: [{ key: 'string', title: 'string|null', item_refs: ['string'] }],
          incident: { site_id: 'uuid', domain: 'string', since: 'ISO-8601|null', last_checked_at: 'ISO-8601|null', last_check_up: 'boolean|null', summary: 'string|null' },
          read_at: 'ISO-8601',
          timezone: 'string',
        },
        responseNotes: 'A card that is not on the screen is 404 not_found (a my-work view of any project is always found). 400 invalid for a key outside the grammar.',
      },
    ],
  },
  {
    path: '/api/hub/list/:kind',
    group: 'hub',
    methods: [
      {
        method: 'GET',
        summary: 'Every visible card of one kind, in run order: deal, clientproject, client, own, emails, admin, money, incident. projects lists the active projects (ready and in progress); new is the whole New spot. Owner session, front session, bast lane.',
        auth: 'required',
        responseExample: { key: 'string', title: 'string', containers: [container], projects: [{ id: 'uuid', name: 'string', stage: 'Ready|In progress', url: 'string', hub_url: 'string' }], others: [{ id: 'uuid', name: 'string', client: 'string|null', stage: 'string', url: 'string' }], fresh: ['object'], read_at: 'ISO-8601', timezone: 'string' },
        responseNotes: 'others (deal only) are open deals not waiting on him. 400 invalid for an unknown kind.',
      },
    ],
  },
  {
    path: '/api/hub/not-now',
    group: 'hub',
    methods: [
      {
        method: 'POST',
        summary: 'Mike\'s Not now on one or more keys. The system picks the return: the next business day, then three business days later, then the third hands it to Dox. scope new only takes a row out of the New spot. Mike\'s session, or the front session on his word with his exact words (task 181b9b49).',
        auth: 'required',
        bodySchema: [
          { name: 'keys', type: 'string[]', required: true, description: `1 to 50 keys. ${hubKeyNote}` },
          { name: 'scope', type: 'string', required: false, description: 'item (default) or new' },
          { name: 'reasons', type: 'string[]', required: false, description: 'too_big, waiting_other, need_info, wrong_day, someone_else' },
          { name: 'note', type: 'string', required: false, description: 'at most 500 characters' },
          { name: 'words', type: 'string', required: false, description: "Mike's exact words, at most 2000 characters. Required from the front session (400 words_required); recorded on the event" },
        ],
        responseExample: { results: [{ key: 'string', return_at: 'ISO-8601|null', bumps: 'number', handed_to_dox: 'boolean', new_cleared: 'boolean', held_by_date: 'boolean' }], event_ids: ['uuid'] },
        responseNotes: 'The front session without words gets 400 words_required; any other lane key 403 owner_only; any other caller 404 not_found.',
      },
    ],
  },
  {
    path: '/api/hub/wrong',
    group: 'hub',
    methods: [
      {
        method: 'POST',
        summary: '"This shouldn\'t be here": hidden at once. An email thread\'s open asks are dismissed with a training note; a report leaves the New spot; anything else is handed to Dox with a comment on its card. Mike\'s session, or the front session on his word with his exact words (task 181b9b49).',
        auth: 'required',
        bodySchema: [
          { name: 'keys', type: 'string[]', required: true, description: `1 to 50 keys. ${hubKeyNote}` },
          { name: 'reason', type: 'string', required: true, description: 'already_done, duplicate, not_mine, out_of_date' },
          { name: 'note', type: 'string', required: false, description: 'at most 500 characters' },
          { name: 'words', type: 'string', required: false, description: "Mike's exact words, at most 2000 characters. Required from the front session (400 words_required); recorded on the event" },
        ],
        responseExample: { results: [{ key: 'string', handoff_id: 'uuid|null', closed: 'boolean' }], event_ids: ['uuid'] },
      },
    ],
  },
  {
    path: '/api/hub/undo',
    group: 'hub',
    methods: [
      {
        method: 'POST',
        summary: 'Undo a Not now, a Wrong, a card put on or taken off Today, or a group change: the state goes back, a handoff it made is voided with a second note on its card, dismissed email asks reopen. Mike\'s session, or the front session on his word with his exact words (task 181b9b49).',
        auth: 'required',
        bodySchema: [{ name: 'event_ids', type: 'string[]', required: true, description: 'the event_ids a not-now, wrong, today, today/off or groups call returned' }, { name: 'words', type: 'string', required: false, description: "Mike's exact words, at most 2000 characters. Required from the front session (400 words_required); recorded on the event" }],
        responseExample: { restored: ['string'] },
      },
    ],
  },
  {
    path: '/api/hub/new',
    group: 'hub',
    methods: [
      {
        method: 'POST',
        summary: 'The report feed: a report page sent to Mike shows in his New spot until his tasks it sits on close or its questions are answered. A repeat slug updates title and url and keeps his state. The bast lane only.',
        auth: 'required',
        bodySchema: [
          { name: 'kind', type: 'string', required: true, description: 'report' },
          { name: 'slug', type: 'string', required: true, description: 'the page slug' },
          { name: 'title', type: 'string', required: true, description: 'the page title' },
          { name: 'url', type: 'string', required: true, description: 'must start with https://reports.becomeindelible.com/' },
          { name: 'task_id', type: 'uuid', required: false, description: 'the card the report was made for' },
          { name: 'mike_task_ids', type: 'string[]', required: false, description: 'his tasks the page sits on' },
          { name: 'question_ids', type: 'string[]', required: false, description: '<task id>:<question id> pairs the page decides' },
          { name: 'sent_at', type: 'ISO-8601', required: true, description: 'when the page was sent' },
        ],
        responseExample: { ref_key: 'report:<slug>' },
      },
    ],
  },
  {
    path: '/api/hub/home',
    group: 'hub',
    methods: [
      {
        method: 'PUT',
        summary: "The switch: on makes the hub Mike's first screen at /dashboard and records his words and when; off puts the Quest Board back. The bast lane only.",
        auth: 'required',
        bodySchema: [
          { name: 'on', type: 'boolean', required: true, description: 'true: the hub is his first screen; false: the Quest Board is' },
          { name: 'source', type: 'string', required: true, description: "Mike's words, where and when (max 300)" },
        ],
        responseExample: { home_view: 'hub', home_switched_at: 'ISO-8601|null', home_switched_source: 'string|null' },
      },
    ],
  },
  {
    path: '/api/hub/handoffs',
    group: 'hub',
    methods: [
      {
        method: 'GET',
        summary: 'What Dox must look at: items Mike put off three times or marked as not belonging on his screen, with his reasons and the card. The bast lane and the dox lane.',
        auth: 'required',
        queryParams: [
          { name: 'state', type: 'string', required: false, description: 'open, done or void' },
          { name: 'project_id', type: 'uuid', required: false, description: 'only this project\'s handoffs' },
        ],
        responseExample: { handoffs: [{ id: 'uuid', key: 'string', kind: 'third_not_now|wrong', reason: 'string|null', reasons: ['string'], note: 'string|null', title: 'string', card_url: 'string|null', task_id: 'uuid|null', question_id: 'uuid|null', project_id: 'uuid|null', thread_key: 'string|null', state: 'open|done|void', outcome: 'string|null', outcome_note: 'string|null', created_at: 'ISO-8601', handled_at: 'ISO-8601|null' }] },
      },
    ],
  },
  {
    path: '/api/hub/handoffs/:id',
    group: 'hub',
    methods: [
      {
        method: 'PATCH',
        summary: 'Dox closes a handoff with what he did. A third Not now\'s hold ends with it. The bast lane and the dox lane.',
        auth: 'required',
        bodySchema: [
          { name: 'state', type: 'string', required: true, description: 'done' },
          { name: 'outcome', type: 'string', required: true, description: 'split, dropped, reassigned, closed, kept, rewritten' },
          { name: 'outcome_note', type: 'string', required: false, description: 'his one line' },
        ],
        responseExample: { handoff: { id: 'uuid', state: 'done', outcome: 'string' } },
        responseNotes: '409 handoff_closed when it is not open; 404 not_found for an unknown id.',
      },
    ],
  },
  {
    path: '/api/hub/deals',
    group: 'hub',
    methods: [
      {
        method: 'GET',
        summary: "Every open deal for the machine's deal pass (dashboard version C step 4): stage, words, whether it has its three price options, its threads and tasks, its follow-up clocks, and on_hub when it has a card on today's screen. Owner session, front session, bast lane.",
        auth: 'required',
        responseExample: {
          deals: [{
            id: 'uuid', name: 'string', status: 'string', step: 'number', step_label: 'string', on_hub: 'boolean',
            client: { id: 'uuid', name: 'string' }, work_type: 'string|null', ask_summary: 'string|null', price_low: 'number|null', price_high: 'number|null',
            total_value: 'number|null', has_options: 'boolean', source_unit_key: 'string|null', source_thread_key: 'string|null', thread_keys: ['string'], task_ids: ['uuid'],
            followups: [{ wait_id: 'uuid', state: 'scheduled|due|drafted|closed', started_at: 'ISO-8601', due_at: 'ISO-8601', label: 'string', last_message_ref: 'string|null', thread_key: 'string|null', task_id: 'uuid|null', draft_id: 'string|null', draft_url: 'string|null' }],
          }],
          read_at: 'ISO-8601',
        },
      },
    ],
  },
  {
    path: '/api/hub/deals/:id/followups',
    group: 'hub',
    methods: [
      {
        method: 'POST',
        summary: 'The newest message on a deal\'s thread. When we wrote last, one follow-up clock runs five business days from it (idempotent on the message; a last message older than ten business days starts none); when they wrote last, open clocks stop. The clock opens a task for Mike holding a drafted follow-up; nothing is sent. The bast lane only.',
        auth: 'required',
        bodySchema: [
          { name: 'thread_key', type: 'string', required: true, description: 'thread:<account>:<thread id>' },
          { name: 'last_message_at', type: 'ISO-8601', required: true, description: 'when the newest message was sent' },
          { name: 'last_message_ref', type: 'string', required: true, description: 'its RFC message id' },
          { name: 'last_from', type: 'string', required: true, description: 'us or them' },
        ],
        responseExample: { followup: { wait_id: 'uuid', state: 'scheduled', due_at: 'ISO-8601', label: 'string' } },
      },
    ],
  },
  {
    path: '/api/hub/deals/followups/:waitId/draft',
    group: 'hub',
    methods: [
      {
        method: 'PUT',
        summary: 'Record the follow-up drafted in Mike\'s inbox for a due clock: kept on the clock, and its link goes on his task as one internal note. Never a send. The bast lane only.',
        auth: 'required',
        bodySchema: [
          { name: 'draft_id', type: 'string', required: true, description: 'the Gmail draft id' },
          { name: 'draft_url', type: 'string', required: true, description: 'a https://mail.google.com/ link to the draft' },
        ],
        responseExample: { followup: { wait_id: 'uuid', state: 'drafted', draft_url: 'string' } },
        responseNotes: '409 not_due before the clock has made his task; 404 not_found for another kind of wait.',
      },
    ],
  },
  {
    path: '/api/hub/money',
    group: 'hub',
    methods: [
      {
        method: 'GET',
        summary: "Money owed to Indelible today, for the machine's reminder pass (dashboard version C step 5): the Stripe pilot's open alert tasks (billing-alert, stripe-alert:<id>, stripe-kind:<kind>; amount and payment date read from the title), QuickBooks invoices more than 30 days past due, and the payment-stop clock's day 30 tasks. Who, what, how much, since when, the drafted reminder, and needs_draft. Names and amounts only, never an email address. Owner session, front session, bast lane.",
        auth: 'required',
        responseExample: {
          items: [{
            key: 'stripe:<kind>:<id>|qbo:<id>|stop:<task id>', source: 'stripe|quickbooks|payment_stop', client: { id: 'uuid', name: 'string' }, what: 'string', amount: 'number|null',
            since: 'YYYY-MM-DD|null', days: 'number|null', draft: { draft_id: 'string', draft_url: 'string', for_amount: 'number', drafted_at: 'ISO-8601' },
            needs_draft: 'boolean', recent_payment_stop_reminder: 'boolean',
          }],
          failed: ['string'],
          read_at: 'ISO-8601',
        },
        responseNotes: '503 money_read_failed when a source could not be read; anyone but the three callers 404 not_found.',
      },
    ],
  },
  {
    path: '/api/hub/money/drafts/:item_key',
    group: 'hub',
    methods: [
      {
        method: 'PUT',
        summary: "Record the reminder drafted in Mike's inbox for one money item's current amount. Never a send. The bast lane only.",
        auth: 'required',
        bodySchema: [
          { name: 'client_id', type: 'uuid', required: false, description: 'the client, when the item has none' },
          { name: 'draft_id', type: 'string', required: true, description: 'the Gmail draft id' },
          { name: 'draft_url', type: 'string', required: true, description: 'a https://mail.google.com/ link to the draft' },
          { name: 'for_amount', type: 'number', required: true, description: 'the amount the draft names; must equal what is owed now' },
        ],
        responseExample: { draft: { item_key: 'string', draft_id: 'string', draft_url: 'string', for_amount: 'number', drafted_at: 'ISO-8601' } },
        responseNotes: '404 not_found for a key not owed today; 409 amount_changed; 409 clock_drafts for a payment-stop item; 503 money_read_failed.',
      },
    ],
  },
];
