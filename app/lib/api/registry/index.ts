/**
 * API Route Registry
 *
 * Structured definitions of all API endpoints. Consumed by GET /api/docs
 * to provide self-documenting API discovery for LLM agents and external tools.
 *
 * IMPORTANT: Update the relevant domain file whenever you add, modify, or remove an API endpoint.
 *
 * Domain files are in this directory — one per domain group.
 */

export interface ParamDef {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'uuid' | 'ISO-8601' | 'string[]' | 'object' | 'file';
  required: boolean;
  description: string;
}

export interface MethodDef {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  summary: string;
  // 'session' = client-portal magic-link session (the client_session cookie), distinct from
  // 'required' (internal staff JWT/API-key auth).
  auth: 'required' | 'none' | 'cron' | 'session';
  roles?: string[];
  queryParams?: ParamDef[];
  bodySchema?: ParamDef[];
  responseExample?: object;
  responseNotes?: string;
}

export interface ApiEndpoint {
  path: string;
  group?: string;
  methods: MethodDef[];
}

import { authEndpoints } from './auth';
import { dashboardEndpoints } from './dashboard';
import { clientEndpoints } from './clients';
import { projectEndpoints } from './projects';
import { taskEndpoints } from './tasks';
import { timeEntryEndpoints } from './time-entries';
import { siteEndpoints } from './sites';
import { sopEndpoints } from './sops';
import { userEndpoints } from './users';
import { billingEndpoints } from './billing';
import { referenceEndpoints } from './reference';
import { adminEndpoints } from './admin';
import { miscEndpoints } from './misc';
import { wareEndpoints } from './wares';
import { accordEndpoints } from './accords';
import { proposalEndpoints } from './proposals';
import { msaEndpoints } from './msa';
import { portalEndpoints } from './portal';
import { contractEndpoints } from './contracts';
import { onboardingEndpoints } from './onboarding';
import { charterEndpoints } from './charters';
import { initiativeEndpoints } from './initiatives';
import { recurringWorkEndpoints } from './recurring-work';
import { modelLedgerEndpoints } from './model-ledger';
import { retainerMonthEndpoints } from './retainer-months';
import { automationEndpoints } from './automation';
import { addendumEndpoints } from './addendums';
import { meetingEndpoints } from './meetings';
import { troubadorEndpoints } from './troubador';
import { contactEndpoints } from './contacts';
import { brandProfileEndpoints } from './brand-profiles';
import { oracleEndpoints } from './oracle';
import { clarityEndpoints } from './clarity';
import { waitEndpoints, awayEndpoints } from './waits';
import { emailOutboxEndpoints } from './email-outbox';
import { engineEndpoints } from './engine';
import { portalChatEndpoints } from './portal-chat';
import { kpiChecklistEndpoints } from './kpis-checklists';
import { taskClaimEndpoints } from './task-claims';
import { designEndpoints } from './design';
import { bastChatEndpoints } from './bast-chat';
import { questBoardEndpoints } from './quest-board';
import { priorityEndpoints } from './priority';
import { hubEndpoints } from './hub';
import { incidentEndpoints } from './incidents';
import { contentPipelineEndpoints } from './content-pipeline';
import { imageEndpoints } from './images';
import { orderCheckEndpoints } from './order-checks';

export const apiRegistry: ApiEndpoint[] = [
  ...authEndpoints,
  ...dashboardEndpoints,
  ...clientEndpoints,
  ...projectEndpoints,
  ...taskEndpoints,
  ...timeEntryEndpoints,
  ...siteEndpoints,
  ...sopEndpoints,
  ...userEndpoints,
  ...billingEndpoints,
  ...referenceEndpoints,
  ...adminEndpoints,
  ...miscEndpoints,
  ...wareEndpoints,
  ...accordEndpoints,
  ...proposalEndpoints,
  ...msaEndpoints,
  ...portalEndpoints,
  ...contractEndpoints,
  ...onboardingEndpoints,
  ...charterEndpoints,
  ...initiativeEndpoints,
  ...recurringWorkEndpoints,
  ...modelLedgerEndpoints,
  ...retainerMonthEndpoints,
  ...automationEndpoints,
  ...addendumEndpoints,
  ...meetingEndpoints,
  ...troubadorEndpoints,
  ...contactEndpoints,
  ...brandProfileEndpoints,
  ...oracleEndpoints,
  ...clarityEndpoints,
  ...waitEndpoints,
  ...awayEndpoints,
  ...emailOutboxEndpoints,
  ...engineEndpoints,
  ...portalChatEndpoints,
  ...kpiChecklistEndpoints,
  ...taskClaimEndpoints,
  ...designEndpoints,
  ...bastChatEndpoints,
  ...questBoardEndpoints,
  ...priorityEndpoints,
  ...hubEndpoints,
  ...incidentEndpoints,
  ...contentPipelineEndpoints,
  ...imageEndpoints,
  ...orderCheckEndpoints,
];

/**
 * Common enums used across the API
 */
export const apiEnums = {
  userRoles: ['tech', 'pm', 'admin', 'designer'],
  projectStatuses: ['quote', 'queue', 'ready', 'in_progress', 'review', 'done', 'suspended', 'cancelled'],
  projectTypes: ['project', 'retainer', 'internal'],
  taskStatuses: ['triage', 'not_started', 'in_progress', 'review', 'done', 'blocked', 'abandoned'],
  taskPriorities: [1, 2, 3, 4, 5],
  mysteryFactors: ['none', 'average', 'significant', 'no_idea'],
  batteryImpacts: ['average_drain', 'high_drain', 'energizing'],
  billingTypes: ['fixed', 'hourly', 'retainer', 'none'],
  clientStatuses: ['active', 'inactive', 'delinquent'],
  clientTypes: ['direct', 'agency_partner', 'sub_client'],
  wareTypes: ['commission', 'charter'],
  accordStatuses: ['lead', 'meeting', 'proposal', 'contract', 'signed', 'active', 'lost'],
  charterBillingPeriods: ['monthly', 'annually'],
  proposalStatuses: ['draft', 'sent', 'accepted', 'rejected', 'changes_requested'],
  contractStatuses: ['draft', 'sent', 'signed'],
  troubadorRunStages: ['planning', 'topic_selection', 'researching', 'ready_for_interview', 'in_production', 'publishing', 'done', 'cancelled'],
  articleStatuses: ['pending_research', 'researched', 'drafting', 'in_review', 'needs_revision', 'approved', 'scheduled', 'published', 'postponed', 'dropped'],
  articleCheckStates: ['pending', 'passed', 'check_failed', 'compliance_hold'],
  interviewStatuses: ['pending', 'in_progress', 'complete'],
  scheduleStatuses: ['active', 'paused', 'ended'],
  siteTypes: ['eleventy', 'wordpress', 'handoff', 'custom'],
  topicArchetypes: ['pillar', 'thought_leadership', 'case_study', 'how_to', 'commodity'],
  oracleSources: ['claude_code', 'workflow', 'openclaw_cron'],
  oracleSessionStatuses: ['running', 'waiting', 'idle', 'ended', 'stale'],
  taskSources: ['portal', 'email', 'internal', 'session'],
  arcStatuses: ['empty', 'open', 'complete'],
  oracleSessionTypes: ['client_work', 'internal', 'systems', 'exploratory'],
  askQueues: ['decide', 'answer', 'review', 'do'],
  askSeverities: ['client_blocking', 'launch_blocking', 'internal'],
  ideaSources: ['session', 'oracle', 'email'],
  ideaStatuses: ['open', 'kept', 'promoted', 'discarded'],
  waitKinds: ['approval', 'clock', 'handoff', 'meeting', 'external', 'switch'],
  waitStates: ['waiting', 'needs_human', 'paused', 'blocked_by_switch', 'done', 'expired'],
  waitActions: ['proceed', 'send', 'escalate', 'task'],
  designSessionStatuses: ['pending', 'active', 'awaiting_input', 'paused_budget', 'stopped', 'publishing', 'closed', 'abandoned'],
  designPublishStatuses: ['awaiting_confirmation', 'expired', 'queued', 'running', 'published', 'blocked_gates', 'blocked_policy', 'conflict', 'failed', 'rolled_back'],
  designPublishKinds: ['publish', 'rollback'],
  designPublishModes: ['per_site', 'pre_launch_only', 'off'],
  designMainRoles: ['client_preview', 'production'],
  designPinStatuses: ['pending', 'sent', 'resolved', 'followup', 'discarded'],
  designChangeDecisions: ['pending', 'accepted', 'denied'],
  designEventRoles: ['designer', 'assistant', 'tool', 'system'],
  designEventKinds: ['text', 'apply', 'thought', 'action', 'result', 'screenshot', 'gate', 'cost', 'plan', 'status', 'followup', 'client_files', 'change', 'publish', 'edit', 'track_stage', 'art_direction', 'brief', 'lib_index'],
  designCommandVerbs: ['stop', 'publish', 'rollback', 'restore', 'close', 'resume', 'refresh_client_files', 'share_drive_folder', 'unshare_drive_folder', 'adopt_branch', 'finish_gates'],
  designCommandStatuses: ['pending', 'claimed', 'done', 'failed'],
  designTrackStages: ['research', 'art_direction', 'home_build', 'refine', 'rest_build', 'review', 'done', 'cancelled'],
  designJobKinds: ['provision', 'research', 'capture', 'process_upload', 'brief', 'wireframe', 'home_build', 'rest_build', 'module', 'bulk_import', 'launch_readiness', 'client_brief_email', 'client_review_email', 'fact_fix'],
  designJobStatuses: ['queued', 'claimed', 'running', 'done', 'failed', 'cancelled'],
};

/**
 * General info about the API for LLM consumers
 */
export const apiInfo = {
  auth: {
    method: 'Bearer token in Authorization header',
    header: 'Authorization: Bearer citadel_<your-api-key>',
    note: 'API keys can be created via POST /api/api-keys or the settings UI.',
  },
  pagination: {
    queryParams: { page: 'Page number (1-based)', limit: 'Items per page (default varies, usually 50)' },
    responseShape: { data: '[]', pagination: { page: 'number', limit: 'number', total: 'number', totalPages: 'number' } },
  },
  softDeletes: 'Most entities use soft delete (is_deleted flag). DELETE requests set is_deleted=true rather than removing records.',
  ids: 'All IDs are UUIDs.',
};
