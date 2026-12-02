# Content pipeline screen: architecture spec

Card: https://citadel.becomeindelible.com/tasks/98a5ee41-eafc-40ec-a9f7-7ae3eabd11fc (written 2026-12-01 by Bast).
Released card (what, why, done when, Mike's words): https://citadel.becomeindelible.com/tasks/1125930a-641e-41fa-9245-866cf19e58de
Project: https://citadel.becomeindelible.com/projects/c14eff96-d72f-40a0-a582-5d018bafc622

Paths are from the Citadel repo root (`app/` is the Next.js app; `app/app/` its routes). Every build task in the project builds to this file. If a build needs something this file does not give, or this file
looks wrong, ask Dox on the build task; do not decide alone.

**Why (the north star).** Mike needs one clear picture of what is happening and what needs him, without hunting or being
overwhelmed. The screen shows the flow of every piece in production so a stalled piece is seen at once. It never creates a
flow: content that publishes on its own gets no review column and no approve button.

**Out of scope.** Changing any pipeline's approval rules. Anything a client sees (no portal route, no client email, no
client-visible comment). Watching for a scheduled run that never starts (job-watch already does that; see 7.4).

---

## 1. The build tasks and what each needs from the shared parts

| Task | Builds | Needs from this spec |
|---|---|---|
| c68ba92d Content pipeline feed in Citadel | the store, the registry, the read builder, the intake route, the lane, the stall rule, the Troubador stage clocks | 2, 3, 4, 5, 6.1, 6.2, 7.1 to 7.3, 9 |
| 1731e1c2 Machine pipelines report their pieces | `report.py`, the lane key, the calls in KNT, the step tags on the monthly cards | 3.2, 3.3, 6.1, 6.4, 8 |
| 9e87ba96 The screen and the Overlook stalled count | `/content`, filters, columns, cards, three Overlook tiles | 4, 6.2, 6.3, 10 |
| 536b99b3 A fault files one fix card | the fault sweep, the fault table, the fix card, the link on the stalled card | 5.3, 6.5, 7 |

Order: c68ba92d first (everything reads its types), then 1731e1c2 and 9e87ba96 in parallel, then 536b99b3.

---

## 2. One record per piece: `ContentPieceView`

Every piece on the board, whatever its source, is built into this one read shape by
`app/lib/content-pipeline/board.ts` (`loadBoard(db, now)`). The screen, the count and the fault sweep all read it; nothing
else re-derives a stage or a stall.

```ts
// app/lib/content-pipeline/types.ts
export type Phase = 'planning' | 'research' | 'drafting' | 'review' | 'approved' | 'scheduled' | 'publishing' | 'published';
export type HolderKind = 'system' | 'person' | 'clock';

export interface ContentPieceView {
  ref: string;                 // stable id across reads, see 2.1
  pipeline: string;            // registry key (section 4)
  pipeline_label: string;
  source: 'troubador' | 'task_chain' | 'reported';
  client: { id: string; name: string } | null;   // the Citadel client (Indelible's own content = client "Indelible")
  publication: string;         // what the filter shows: the site name for Troubador, the registry label otherwise
  site_id: string | null;
  content_type: 'article' | 'news_briefing' | 'monthly_post';
  title: string;
  stage: { key: string; label: string; phase: Phase; index: number };  // label = the pipeline's own word
  holder: { kind: HolderKind; name: string; user_id: string | null; approver: string | null };
  stage_started_at: string;    // ISO; when the piece entered this stage
  due_at: string | null;       // ISO; for a clock stage (scheduled date, interview clock), when waiting ends
  limit_minutes: number | null;// null = never stalls (published)
  stalled: null | { since: string; for_minutes: number; kind: 'system' | 'person'; reason: string };
  fault: null | { id: string; task_id: string | null; task_url: string | null; task_title: string | null; task_status: string | null };
  links: { open: string; live: string | null };  // open = the existing record (article page, task, live URL); never an action
  updated_at: string;
}
```

### 2.1 `ref`, the piece's stable id

| Source | ref | Example |
|---|---|---|
| Troubador article | `troubador:article:<article uuid>` | |
| Troubador run with no articles yet | `troubador:run:<run uuid>` | a run in planning or topic selection |
| Task chain | `chain:<pipeline>:<chain key>` | `chain:indelible-monthly:2026-12` |
| Reported | `reported:<pipeline>:<piece_key>` | `reported:knt:run-2026-12-02`, `reported:knt:<slug>` |

`ref` is what the URL, the fault table and the tests use. The screen keys cards by it.

---

## 3. The three sources

### 3.1 Troubador: read from Citadel's own rows

Troubador client articles and interview articles (Indelible's interview articles are Troubador runs on the Indelible site,
`becomeindelible.com`, site 171b10a6) are read live from `troubador_articles` and `troubador_runs`. Nothing is copied
into `content_pieces`, and the Troubador worker reports nothing.

Which rows: articles not deleted whose status is not `dropped` or `postponed`, on runs not deleted and not `cancelled`,
plus `published` ones whose `status_changed_at` is within `PUBLISHED_VISIBLE_DAYS` (7). Runs in `planning` or
`topic_selection` with no live article appear as one run card each.

**Stage derivation** (article status, read with its run's stage):

| Stage key (label) | When | Phase | Holder | Limit |
|---|---|---|---|---|
| `planning` (Planning) | run card, run stage planning | planning | person: run assignee (sets the brief ready) | 7 days |
| `topic_selection` (Topic selection) | run card, run stage topic_selection | planning | person: run assignee (picks topics) | 7 days |
| `pending_research` (Pending research) | article pending_research | research | system: Troubador worker | 24 hours |
| `researched` (Researched) | article researched, run researching | research | system: Troubador worker (posts interview questions) | 24 hours |
| `ready_for_interview` (Ready for interview) | article researched, run ready_for_interview | research | clock: the interview, due = the run's `troubador_interviews.updated_at` (else its `created_at`, else the run's `stage_changed_at`; the same anchor the skill's clock uses) + the interview wait (`WAIT_DAYS` = 7 in the Troubador skill's `lib/interview_clock.py`, overridable by `interview.wait_days` in its global config, unset today; Citadel keeps its own copy as `TROUBADOR_INTERVIEW_WAIT_DAYS`) | 1 day after due, then a system fault: the interview clock should have advanced the run |
| `drafting` (Drafting) | article drafting, or researched with run in_production | drafting | system: Troubador worker | 24 hours |
| `in_review` (In review) | article in_review | review | person: run assignee; approver line: "Editor <name>, or the client on the portal" | 7 days |
| `needs_revision` (Needs revision) | article needs_revision | drafting | system: Troubador worker (rewrites from feedback) | 24 hours |
| `approved` (Approved) | article approved, or scheduled with no date | approved | system: Troubador worker and publish driver | 24 hours |
| `scheduled` (Scheduled) | article scheduled with a date | scheduled | clock: due = `scheduled_date` | 26 hours after due (the publish driver runs every 30 minutes; some sites deploy on a daily rebuild) |
| `published` (Published) | article published | published | none | never |

Overrides: `check_state = compliance_hold` makes any stage person-held by the run assignee with reason "Held by the
compliance check". An article whose `claimed_at` lease is live is not stalled while the lease holds (the worker is on it).

Approval: `in_review` is the only review stage in any pipeline today. It comes from the pipeline itself (the article
route's `approve` action is pm or admin only; the portal's approve route lets the client approve). The screen shows who
holds it and adds no way to approve.

**Stage clocks (new columns, task c68ba92d).** Troubador rows carry no "entered this stage" time today.
- `Article.status_changed_at DateTime @default(now())` and `TroubadorRun.stage_changed_at DateTime @default(now())`.
- One helper, `app/lib/troubador/stage-clock.ts`: `articleStatusData(from, to)` returns `{ status: to }` plus
  `status_changed_at: new Date()` only when `to !== from`; `runStageData(from, to)` the same for `stage`. Every writer uses
  it: the article PATCH route, portal approve, portal request-changes, the article comments route (needs_revision), and
  every `troubadorRun.update` that sets `stage` (runs/[id], interview-complete, proposals, articles, interview-questions,
  `lib/troubador/run-stage.ts`). `troubadorRun.create` and `article.create` get the default.
- A guard test (`app/lib/troubador/__tests__/stage-clock-writers.test.ts`) reads every non-test `.ts` file under `app/app/`
  and `app/lib/` and fails when a `article.update`/`troubadorRun.update` data object names `status`/`stage` in a file that
  does not import `stage-clock`. This is how the clock stays right as writers are added later.
- Backfill in the same migration: `status_changed_at` = the newest `activity_logs.created_at` where `entity_type =
  'article'`, `action = 'status_changed'`, `entity_id` = the article and `changes->'status'->>'to'` = its current status;
  else `updated_at`. Runs: `updated_at`.

### 3.2 Task chain: the monthly post, read from its Citadel cards

Indelible's monthly SEO rules post is a chain of four Citadel cards filed by
`~/.claude/tools/seo-rules-monthly/seo_rules_monthly.py` in project efe50f0e, tagged `monthly-rules` and
`monthly-rules:<YYYY-MM>`, each blocked by the one before, all worked by Bast. Citadel reads the chain; the script does
not report.

- Chain: the non-deleted tasks tagged `monthly-rules:<ym>` and not tagged `test-run`. Chain key = `<ym>`. Title = "SEO and
  AI search rules, <Month YYYY>".
- Step of each card: its `content-step:<key>` tag (task 1731e1c2 adds `--tag content-step:<key>` to each step in
  `STEPS`); a card without the tag takes its place by `created_at` order (the script files them in step order).
- Stage = the first card in step order whose status is not `done` or `abandoned`; when all are done, `published`.
  `stage_started_at` = the `completed_at` of the card before it, else the first card's `created_at`.
- Holder: the card's assignee (Bast = system). A card tagged `needs-mike` or `awaiting-clarification` is person-held
  (Mike) with reason "Waiting on Mike: <card title>".
- Limit: the card's `due_date` plus 1 day when it has one, else 2 days.
- Fault link: the stalled step card itself is the fix card (it is already a card being worked). No new card is filed for a
  task chain (7.3).
- `links.open` = the step card; `links.live` = the live URL from the published post card's `live_url` when set.
- Shown until 7 days after the last card's `completed_at`.

### 3.3 Reported: machine pipelines push into `content_pieces`

Kratom News Today (Herald writes its briefings) and Indelible's daily news post report through the intake (6.1) with the
machine helper (6.4). The store is section 5.1.

---

## 4. The pipeline registry: stages, limits, holders

One typed constant, `app/lib/content-pipeline/pipelines.ts`, is the only place stages, their order, their limits, their
holders and any review stage are set. Changing a limit is a one-line commit there. The intake refuses a pipeline or stage
not in it.

```ts
export interface StageDef {
  key: string; label: string; phase: Phase;
  holder: HolderKind;          // who must act for the piece to leave this stage
  holder_name?: string;        // shown for system and clock stages, e.g. "Troubador worker"
  limit_minutes: number | null;// null = never stalls
  review?: { approver: string };   // only a stage the pipeline itself gates on a person's yes
  terminal?: boolean;
}
export interface PipelineDef {
  key: string; label: string; source: 'troubador' | 'task_chain' | 'reported';
  content_type: ContentPieceView['content_type'];
  site_id: string | null;      // the Citadel site the content lands on
  auto_publishes: boolean;     // true = no stage may carry `review` or phase 'review' (tested)
  fault_repo: string;          // the repo tag a fix card carries: troubador 'bast-machine' (the worker and the publish
                               // driver live in the Troubador skill), knt 'kratom-news-today', indelible-daily
                               // 'indelible-site', indelible-monthly none (it never files, 3.2)
  job_watch_id?: string;       // job-watch's id for the same job, so a fault links its card (7.3)
  stages: StageDef[];
}
```

| Pipeline key | Label | Source | Type | Site | Auto-publishes | Stages in order (key: label, phase, holder, limit) |
|---|---|---|---|---|---|---|
| `troubador` | Troubador | troubador | article | per row | no | as the table in 3.1 |
| `knt` | Kratom News Today | reported | news_briefing | 0d518d85 (kratomnewstoday.com) | yes | `research`: Research, research, system "KNT daily run", 85 min; `writing`: Writing and review, drafting, system, 65 min; `deploy`: Deploy, publishing, system, 50 min; `live_check`: Live check, publishing, system, 15 min; `published`: Published, published, terminal |
| `indelible-daily` | Indelible daily news | reported | news_briefing | 171b10a6 (becomeindelible.com) | yes | `research`, `writing`, `deploy`, `live_check` as KNT; `social_post`: Social posts, publishing, system, 30 min; `published` terminal |
| `indelible-monthly` | Indelible monthly rules post | task_chain | monthly_post | 171b10a6 | yes | `sources`: Rule sources, research; `robotic`: Robotic-sound pass, drafting; `kit`: Rules kit, drafting; `post`: Post, publishing; `published` terminal. Holder and limit per 3.2 |

KNT's limits sit just past its own timeouts (research 2 tries of 40 minutes, the publish agent 2 tries of 30 minutes,
deploy find and watch 23 minutes twice), so the script's own failure report (a `fault`) arrives before a stall does; the
stall catches a run that was killed or hung. `knt.job_watch_id = 'knt-daily-publish'`. Troubador's `job_watch_id` is
`troubador-worker` for worker stages and `troubador-publish-driver` for `approved` and `scheduled` (a per-stage
`job_watch_id` on `StageDef` overrides the pipeline's).

Herald is not its own pipeline: its only scheduled use is KNT's research and writing, so its pieces are KNT's. Indelible's
daily stages are provisional: nothing runs that pipeline yet (project d2f0a487's daily script is not built). Whoever builds
that script reports with these keys, or changes them here in the same commit.

Registry tests (task c68ba92d): every key unique; every stage of an `auto_publishes` pipeline has no `review` and no
phase `review`; exactly one terminal stage per reported pipeline; the Troubador entry's stage keys match the 3.1 table.

---

## 5. The data model (task c68ba92d's migration)

### 5.1 `ContentPiece`, one row per reported piece

```prisma
model ContentPiece {
  id               String    @id @default(uuid()) @db.Uuid
  pipeline         String    @db.VarChar(40)   // registry key
  piece_key        String    @db.VarChar(200)  // the pipeline's own id: slug, or run-<YYYY-MM-DD>
  run_key          String?   @db.VarChar(100)  // groups one run's pieces (KNT: the date)
  title            String    @db.VarChar(500)
  stage            String    @db.VarChar(40)   // registry stage key
  stage_started_at DateTime
  last_report_at   DateTime
  fault_reason     String?   @db.Text          // a reported failure; cleared by the next stage move
  fault_at         DateTime?
  ended_at         DateTime?                   // off the board: no_news, replaced, not_published, dropped
  end_reason       String?   @db.VarChar(40)
  published_url    String?   @db.VarChar(500)
  published_at     DateTime?
  detail           Json?                       // the reporter's small extras, 4 KB at most
  created_at       DateTime  @default(now())
  updated_at       DateTime  @updatedAt
  events           ContentPieceEvent[]

  @@unique([pipeline, piece_key])
  @@index([pipeline, ended_at])
  @@index([stage_started_at])
  @@map("content_pieces")
}

model ContentPieceEvent {
  id           String       @id @default(uuid()) @db.Uuid
  piece_id     String       @db.Uuid
  piece        ContentPiece @relation(fields: [piece_id], references: [id], onDelete: Cascade)
  stage        String?      @db.VarChar(40)
  at           DateTime
  fault_reason String?      @db.Text
  end_reason   String?      @db.VarChar(40)
  created_at   DateTime     @default(now())

  @@index([piece_id, at])
  @@map("content_piece_events")
}
```

Events are the history that later tunes the limits (how long stages really take). Nothing reads them on the board.

### 5.2 Troubador columns

`troubador_articles.status_changed_at` and `troubador_runs.stage_changed_at`, both `NOT NULL DEFAULT now()`, backfilled as
3.1 says.

### 5.3 `ContentFault`, one row per fault (task 536b99b3's migration)

```prisma
model ContentFault {
  id            String    @id @default(uuid()) @db.Uuid
  fault_key     String    @db.VarChar(200)       // section 7.2
  open_key      String?   @unique @db.VarChar(200) // = fault_key while open, null once cleared: one open row per fault
  pipeline      String    @db.VarChar(40)
  stage         String?   @db.VarChar(40)
  reason        String    @db.Text
  piece_refs    String[]                          // the refs stalled under it at the last sweep
  task_id       String?   @db.Uuid                // the fix card (filed, or an existing card it linked)
  task_linked   Boolean   @default(false)         // true = linked an existing card, not filed
  first_seen_at DateTime
  last_seen_at  DateTime
  cleared_at    DateTime?
  created_at    DateTime  @default(now())
  updated_at    DateTime  @updatedAt

  @@index([fault_key])
  @@index([cleared_at])
  @@map("content_faults")
}
```

`task_id` is a plain uuid with no foreign key, so the Task model is not touched; the read joins it by id.

Naming: tables `content_*`, code under `app/lib/content-pipeline/`, routes under `/api/content-pipeline/`, the screen at
`/content`, the lane `content-feed`, tags `content-fault`, `content-fault:<key>`, `content-step:<key>`.

---

## 6. Interfaces

### 6.1 `POST /api/content-pipeline/report` (the intake; task c68ba92d)

Who: a key on lane `content-feed` (6.6), or a pm/admin session (for tests and a hand fix). Body, zod `.strict()`
(unknown keys are refused with 400 `unknown_fields`, as the article route does):

```jsonc
{
  "pipeline": "knt",                 // registry key with source 'reported'; else 400 unknown_pipeline
  "piece": "run-2026-12-02",         // ^[a-z0-9][a-z0-9._:-]{0,199}$
  "title": "Briefings for 2 December",// required when the piece is new; else 400 title_required
  "stage": "research",               // registry stage key; else 400 unknown_stage. Required unless fault or end is sent
  "at": "2026-12-02T13:00:05Z",      // optional, default now; more than 5 minutes ahead is 400 bad_time
  "run": "2026-12-02",               // optional run_key
  "fault": "research returned status=perplexity_quota",  // optional, 500 characters at most
  "end": "no_news",                  // optional: no_news | replaced | not_published | dropped
  "replaces": "run-2026-12-02",      // optional: ends that piece with end_reason 'replaced'
  "published_url": "https://kratomnewstoday.com/briefings/<slug>/", // optional, http or https
  "detail": {}                       // optional object, 4 KB of JSON at most
}
```

Rules, all in one transaction:
- Upsert on `(pipeline, piece)`. A stage move sets `stage`, `stage_started_at = at`, clears `fault_reason`/`fault_at`,
  and writes one event. A report whose `at` is older than the row's `stage_started_at` changes no stage (replays and
  the spool's late sends are harmless) and answers `changed: false`.
- `fault` sets `fault_reason` and `fault_at = at` and writes an event. The stage stays.
- `end` sets `ended_at = at`, `end_reason`. `published` (a terminal stage) sets `published_at = at` and keeps the piece
  on the board for 7 days.
- `replaces` ends the named piece of the same pipeline (not found is fine).
- Answers 200 `{ "piece": ContentPieceView, "changed": true|false }`. Errors through `handleApiError`.
- No activity log, no notification, no Slack: a report is data, not a message.

### 6.2 `GET /api/content-pipeline/pieces` (the read; task c68ba92d)

Who: pm or admin session (`requireAuth` + `requireRole(['pm','admin'])`); no lane holds it. Query params, all optional and
combinable: `pipeline`, `client_id`, `type` (content_type), `stage` (a phase, or `<pipeline>:<stage key>`), `holder`
(`system`, or a user id), `stalled=1`. Answer:

```jsonc
{
  "generated_at": "...",
  "pieces": [ContentPieceView],          // filtered, sorted: stalled first (longest first), then stage index, then stage_started_at
  "pipelines": [{ "key", "label", "auto_publishes", "has_review": false, "stages": [{ "key","label","phase","review": null }] }],
  "facets": { "clients": [{ "id","name","count" }], "holders": [{ "kind","name","user_id","count" }] },
  "counts": { "total": 0, "stalled": 0, "stalled_system": 0, "stalled_person": 0 }
}
```

Facets and counts are over the unfiltered board, so the filter menus never empty themselves. `loadBoard(db, now)` builds
the whole board in a handful of queries (articles with run, site and assignee; bare runs; the monthly chains; open and
recent `content_pieces`; open `content_faults`), all small. No cache.

### 6.3 The stalled count (task 9e87ba96)

`countStalled(db, now): Promise<{ stalled: number; href: '/content?stalled=1' }>` in `app/lib/content-pipeline/count.ts`,
a filter over `loadBoard`. It is read in three places, each degrading to "no tile" on its own failure:
- the Quest Board top row (Mike's first screen, `home_view = quest`): `QuestSummary.content: { stalled; href } | null`
  from `loadSummary` as one more `part()` (the sixth), and a fifth tile in `Scores` (its grid becomes five columns at `md`) with
  `TILE_HREFS.content = '/content?stalled=1'`;
- the Home screen tile strip (`/dashboard?view=home`): a `content` tile from `GET /api/home`;
- the classic Overlook (`AdminOverlook` and `PmOverlook`): one stat card with the same link.
A zero shows as a quiet 0, never hidden, so the way to the screen is always there.

### 6.4 The machine helper: `~/.claude/tools/content-feed/report.py` (task 1731e1c2)

Stdlib only, runs on `/usr/bin/python3` (3.10, the cron Python). Saved through `machine_repo.py` like every tool.

```
report.py --pipeline knt --piece <key> [--title T] [--stage S] [--run R] [--fault TEXT] [--end REASON]
          [--replaces KEY] [--published-url URL] [--at ISO] [--dry-run]
```

- Key: `keyfile.py`'s `key_path('content-feed')` (`/home/mike/.config/citadel-keys/content-feed.token`), read at run
  time, never printed. Base URL from `CITADEL_BASE_URL`, default `https://citadel.becomeindelible.com`.
- Never stops the pipeline: 5 second timeout; on any network or 5xx failure it appends the body (with its `at` filled in)
  to `~/.local/state/content-feed/spool.jsonl` and exits 0; each call first sends up to 50 spooled lines, oldest first.
  A 4xx is a bug in the caller: logged and dropped, exit 0. Exit 2 only for bad arguments. Log:
  `~/.local/log/content-feed.log`, one line per call.
- Bash callers wrap it: `report() { /usr/bin/python3 ~/.claude/tools/content-feed/report.py "$@" || true; }`.

**When KNT reports** (`~/Documents/kratom-news-today/scripts/daily-publish.sh`):

| Point in the script | Call |
|---|---|
| before "Running Herald research" | `--piece run-<date> --run <date> --title "Briefings for <date>" --stage research` |
| before the synthesis and publish agent | `--piece run-<date> --stage writing` |
| `NO NEWS` | `--piece run-<date> --end no_news` |
| "Detected published briefing(s)", once per slug | `--piece <slug> --run <date> --title "<frontmatter title>" --stage deploy --replaces run-<date>` |
| before the liveness check | each slug `--stage live_check` |
| `SUCCESS: published and verified live` | each slug `--stage published --published-url https://kratomnewstoday.com/briefings/<slug>/` |
| every `ERROR:` exit and `LIVENESS FAIL` | the pieces of this run (`run-<date>` or the slugs) `--fault "<the ERROR line>"` |

Pieces that fail the compliance check go to `drafts/failed/` and are never published; they are not reported.

### 6.5 The fault sweep (task 536b99b3)

`sweepContentFaults(db, now, { dryRun }): Promise<ContentFaultReport>` in `app/lib/content-pipeline/faults.ts`, called
from `POST /api/waits/sweep` (every 15 minutes, lane bellringer) as one more part beside `slack_digest`: a failure returns
`{ error }` in the sweep's answer and never fails the sweep; `?dry_run=1` writes nothing. Section 7 is its rule. Its answer:
`{ open: n, filed: [{ fault_key, task_id }], linked: [...], cleared: [...], skipped_off: boolean }`.
`CONTENT_FAULT_CARDS=off` in the environment stops filing and linking (the board still shows stalls); default on.

### 6.6 The lane `content-feed`

- `app/lib/auth/lane-scopes.ts`: add `content-feed` to `LANES`, `LANE_IDENTITY['content-feed'] = 'bast'`,
  `ALWAYS_ENFORCED_LANES`, and `LANE_ROUTES['content-feed'] = [r('POST', '/api/content-pipeline/report')]`. A lane test
  like `lane-front-session.test.ts`.
- `~/.claude/tools/citadel-keys/mint_lane_key.py`: the same lane in its `LANE_IDENTITY` mirror and `ALWAYS_ENFORCED`
  (its unittest keeps the two equal). The key is minted with `mint_lane_key.py --lane content-feed` after the Citadel
  deploy, by task 1731e1c2, the way every lane key is minted.

### 6.7 API registry

`app/lib/api/registry/content-pipeline.ts` lists the two routes (report, pieces) with their shapes, wired in
`app/lib/api/registry/index.ts` (`instructions/api-routes.md`).

---

## 7. Stalled, who holds it, and the one fix card per fault

### 7.1 Stalled

A piece is stalled when any of these holds:
1. it carries a reported `fault_reason` (stalled since `fault_at`, kind system, reason = the fault text);
2. its stage is `system` or `person` held and `now - stage_started_at > limit_minutes`;
3. its stage is a `clock` stage and `now - due_at > limit_minutes`; such a stall is a system fault (the clock's owner,
   the publish driver or the interview clock, should have moved it).

A live claim lease (Troubador `claimed_at`) suspends rule 2. `for_minutes` counts from when the limit ran out (rule 1:
from `fault_at`). Published and terminal stages never stall.

### 7.2 System fault or a person

`stalled.kind` is the stage's holder kind after overrides (3.1 compliance hold, 3.2 needs-mike), with clock stages
counted as system. Reasons, first that applies:
- the reported fault text;
- Troubador `check_state = check_failed`: "Failed a content check";
- an open fault card: "Being fixed: <card title>";
- else "No progress from <holder name> for <duration>" (system) or "Waiting on <name> for <duration>" (person).

A person-held stall never files a card: the card shows who holds it and the person's own work is where it moves.

### 7.3 The one path that files a fix card

Only `sweepContentFaults` files. For each stalled piece with kind system:
- **fault key**: a reported fault → `<pipeline>:run:<run_key or piece_key>`; a stage stall →
  `<pipeline>:<site_id or ->:<stage key>`. One stopped worker that stalls four articles on one site is one key, one card.
- **task chain pieces** (3.2): no card is filed; the open row links the stalled step card (`task_linked = true`).
- Open row exists for the key → update `last_seen_at`, `piece_refs`. Nothing else.
- No open row → look for an existing open card, in order: a task tagged `content-fault:<key>` not done or abandoned; the
  stage's `job_watch_id` card (a task tagged `job-watch:<id>`, open). Found → open a row linked to it. Not found → in one
  transaction, open the row and create the card:
  - assignee Bast, no project, status `not_started`, source `internal`, created by Bast, no site (the fault is in a
    machine job, and a site's Bast switch must not hold the fix), client = the piece's client;
  - tags `content-fault`, `content-fault:<key>`, `repo:<fault_repo>`; no tier tag (Dox sizes it). A task tag holds 50
    characters, so a key too long for it (a Troubador key carries a site uuid) is tagged `content-fault:#<hash of the key>`;
  - priority high when any stalled piece is a client's (client not Indelible), else normal;
  - title `Content pipeline fault: <pipeline label> stuck at <stage label>`; description lines: what (the pieces, their
    stage, since when, the reason, a link to `/content?stalled=1&pipeline=<key>`), "Why it matters: <the why above>",
    "Done when: every piece under this fault has left the stage or is ended, and the cause is fixed", "Finalized by:
    nothing; done is done." Fix cards are bugs in a live product, so they are ordinary cards, never Triage (handbook 10).
- Open rows whose key is no longer faulted → `cleared_at = now`, `open_key = null`, and one internal comment on a card the
  sweep filed itself (not a linked one): "Cleared <time>: no piece is stalled under this fault now." The card is left for
  its worker to close.
- A key whose last row cleared under 24 hours ago and whose card is still open reopens that row instead of filing again.

The board joins `content_faults` (open rows) by `piece_refs`, so a stalled card shows its fix card's link and status.

---

## 8. Shared choices

- **Dependencies**: none new, in Citadel or on the machine. Prisma, zod, React Query and the existing UI library only.
- **Config and secret names**: lane key file `/home/mike/.config/citadel-keys/content-feed.token`; env
  `CONTENT_FAULT_CARDS` (Citadel); `CITADEL_BASE_URL` (machine, existing). Constants in `pipelines.ts`:
  `PUBLISHED_VISIBLE_DAYS = 7`, `TROUBADOR_INTERVIEW_WAIT_DAYS = 7`.
- **Errors**: `ApiError` codes `unknown_pipeline`, `unknown_stage`, `title_required`, `bad_time`, `unknown_fields`, through
  `handleApiError`.
- **Security**: the intake is on an always-enforced lane holding one route; bodies are strict and bounded; nothing here is
  selected by any portal route; titles and client names are staff-only. The read is pm/admin only.
- **Tests** (vitest, next to the code; every suite run through
  `python3 ~/.claude/tools/test-guard/guard_run.py -- <command>`, one suite at a time):
  - c68ba92d: registry invariants; Troubador derivation table row by row; stage-clock helper and the writer guard;
    backfill SQL on a fixture; intake upsert, stage move, stale `at`, fault, end, replaces, unknown keys; the lane allows
    only the report route; stall rules 1 to 3 and the lease exception; task chain stage and holder.
  - 1731e1c2: `report.py` body building, spool and flush, never non-zero on network failure; the lane mirror unittest; a
    dry run of the KNT script's report lines.
  - 9e87ba96: filters narrow the list; with `pipeline=knt` no review column renders; no element on the screen approves
    anything; the three tiles link to `/content?stalled=1`.
  - 536b99b3: a simulated fault files exactly one card; a second sweep files none; a matching job-watch card is linked, not
    duplicated; a cleared fault comments once; the board shows the card link.

---

## 9. How the design meets each task

**c68ba92d (feed).** "Troubador pieces show with their stage and holder": 3.1 through `loadBoard`, read at
`GET /api/content-pipeline/pieces`. "The intake accepts a machine pipeline's piece": 6.1. "A piece past its stage limit
reads stalled with how long and the reason": 7.1 and 7.2 on every view. Its files: `prisma/schema.prisma` and one
migration (5.1, 5.2), `app/lib/content-pipeline/{types,pipelines,board,stall}.ts`, `app/lib/troubador/stage-clock.ts` and its
writers, `app/app/api/content-pipeline/{report,pieces}/route.ts`, the lane (6.6, Citadel half), the registry (6.7).

**1731e1c2 (machine reports).** Builds 6.4 and calls it from KNT; mints the lane key; adds `content-step:<key>` tags in
`seo_rules_monthly.py` (its first unattended run is 2027-01-05; cards without the tag still read by filing order). Herald shows
through KNT (section 4). Interview articles need no reporting (3.1). See 11 for the daily post.

**9e87ba96 (screen and count).** Section 10 and 6.3; reads only 6.2 and `countStalled`.

**536b99b3 (fault card).** Section 7.3 and 6.5, with the `ContentFault` migration (5.3). The stalled card shows the link
from the view's `fault` field.

---

## 10. The screen (task 9e87ba96)

- Route `/content` (`app/app/(app)/content/page.tsx`), its own screen. Sidebar and mobile nav: "Content pipeline" at the
  top of the Troubador section, pm and admin only. Filters live in the URL (`?pipeline=&client_id=&type=&stage=&holder=&stalled=1`)
  so the Overlook link opens it filtered; one hook `app/lib/hooks/use-content-pipeline.ts` (React Query, 60 second refetch).
- **Columns.** With one pipeline chosen: that pipeline's own stages in order, in its own words. With none: the phases
  (Planning, Research, Drafting, Review, Approved, Scheduled, Publishing, Published), each card wearing its pipeline's own
  stage word. A column shows only when a visible pipeline has a stage in it, so Review appears only while a pipeline with
  a review stage is in view, and an auto-publishing pipeline never has one.
- **Card.** Title, publication, pipeline, the stage word, who holds it (for a review stage, the approver line), time in
  stage. Stalled: a status line in words with an icon ("Stalled 3 days: No progress from Troubador worker"), a tinted
  ground with a full hairline, and the fix card's link when there is one. No colored edge stripe and no stock rounded
  corners (CLAUDE.md, Cards rule). The card opens `links.open`; it carries no action button of any kind.
- Filters: client or publication, content type, stage, who holds it, stalled only. Components from `/components/ui/`,
  CSS variable classes, the terminology hook where a label has a term.

---

## 11. Left open (named, not decided here)

1. **Indelible's daily news post has no runner yet** (project d2f0a487: no script, no cron line). Its stages are in the
   registry; the report calls belong in that project's daily-run script, not in task 1731e1c2. Until then the board has
   no daily pieces. Asked of Dox on task 1731e1c2, whose done-when names five pipelines reporting.
2. **Troubador publish errors** (`publish-driver-state.json` `last_error`, today Herbal Dream git pull errors) are not
   reported; the board shows such a piece as stalled at `approved` or `scheduled` with the generic reason. Reporting them
   through the intake as a `fault` on `troubador:article:<id>` needs the intake to accept the `troubador` pipeline for
   faults only; no task covers it.
3. **A run that never starts** (KNT's 8:00 run missing) makes no card; job-watch's `knt-daily-publish` entry stays the
   watch for it.
