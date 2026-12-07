import type { EntityImage } from '@/lib/images/lookup';

/** Picture columns and the looked-up picture (project 976f672f; spec 3.2). Present on the single reads; lists carry `image` only. */
export interface EntityImageColumns {
  image?: EntityImage;
  logo_url?: string | null;
  logo_dark_url?: string | null;
  logo_source?: 'agent' | 'person' | null;
  icon?: string | null;
  icon_source?: 'agent' | 'person' | null;
  thumbnail_url?: string | null;
  image_fetch_status?: string | null;
  image_fetch_note?: string | null;
}

// Client types
export type ClientType = 'direct' | 'agency_partner' | 'sub_client';
export type ClientStatus = 'active' | 'inactive' | 'delinquent';
export type RetainerUsageMode = 'low' | 'medium' | 'high' | 'actual';
export type HostedBy = 'indelible' | 'client' | 'other';

export interface Client extends EntityImageColumns {
  id: string;
  name: string;
  type: ClientType;
  status: ClientStatus;
  primary_contact: string | null;
  email: string | null;
  phone: string | null;
  retainer_hours: number | null;
  hourly_rate: number | null;
  retainer_usage_mode: RetainerUsageMode;
  parent_agency_id: string | null;
  notes: string | null;
  tier?: number;           // priority tier, 1 highest to 3 lowest (default 2)
  tier_reviewed?: boolean; // false until someone sets the tier
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface ClientWithRelations extends Client {
  sites?: Site[];
  sub_clients?: Client[];
  parent_agency?: { id: string; name: string } | null;
  sites_count?: number;
  sub_clients_count?: number;
}

export interface CreateClientInput {
  name: string;
  type?: ClientType;
  status?: ClientStatus;
  primary_contact?: string;
  email?: string;
  phone?: string;
  retainer_hours?: number;
  hourly_rate?: number;
  parent_agency_id?: string;
  notes?: string;
}

export interface UpdateClientInput {
  name?: string;
  type?: ClientType;
  status?: ClientStatus;
  primary_contact?: string | null;
  email?: string | null;
  phone?: string | null;
  retainer_hours?: number;
  hourly_rate?: number;
  retainer_usage_mode?: RetainerUsageMode;
  parent_agency_id?: string;
  notes?: string | null;
  tier?: 1 | 2 | 3;
}

export interface ClientListResponse {
  clients: ClientWithRelations[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Site types
export type SiteType = 'eleventy' | 'wordpress' | 'handoff' | 'custom';

export interface SitePublishingConfig {
  site_type: SiteType | null;
  repo_url: string | null;
  repo_branch: string | null;
  content_dir: string | null;
  wp_base_url: string | null;
  wp_default_author: string | null;
  wp_default_category: string | null;
  handoff_method: string | null;
  handoff_recipient: string | null;
  // Staging + Bast worker config
  prod_branch: string | null;
  staging_branch: string | null;
  staging_url: string | null;
  staging_auth_user: string | null;
  staging_auth_password: string | null;
  bast_enabled: boolean;
  auto_deploy: boolean;
}

export interface Site extends SitePublishingConfig, EntityImageColumns {
  id: string;
  name: string;
  url: string | null;
  client_id: string;
  hosted_by: HostedBy;
  platform: string | null;
  hosting_plan_id: string | null;
  hosting_discount: number | null;  // Fixed $ discount off hosting plan rate
  maintenance_plan_id: string | null;
  maintenance_assignee_id: string | null;
  notes: string | null;
  tier?: number;                            // priority tier, 1 highest to 3 lowest (default 2)
  tier_reviewed?: boolean;                  // false until someone sets the tier
  update_window?: 'off_hours' | 'any_time'; // when updates may run; new sites off_hours
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface SiteWithRelations extends Site {
  client?: { id: string; name: string };
  hosting_plan?: { id: string; name: string; rate: number } | null;
  maintenance_plan?: { id: string; name: string; rate: number; frequency?: string } | null;
  maintenance_assignee?: { id: string; name: string; email: string } | null;
  domains?: Domain[];
  domains_count?: number;
  primary_domain?: Domain | null;  // The domain marked is_primary
}

export interface CreateSiteInput {
  name: string;
  url?: string;
  client_id: string;
  hosted_by?: HostedBy;
  platform?: string;
  site_type?: SiteType | null;
  hosting_plan_id?: string;
  hosting_discount?: number;
  maintenance_plan_id?: string;
  maintenance_assignee_id?: string | null;
  notes?: string;
}

export interface UpdateSiteInput {
  name?: string;
  client_id?: string | null;
  hosted_by?: HostedBy;
  platform?: string | null;
  hosting_plan_id?: string | null;
  hosting_discount?: number | null;
  maintenance_plan_id?: string | null;
  maintenance_assignee_id?: string | null;
  notes?: string | null;
  // Troubador publishing config
  site_type?: SiteType | null;
  repo_url?: string | null;
  repo_branch?: string | null;
  content_dir?: string | null;
  wp_base_url?: string | null;
  wp_default_author?: string | null;
  wp_default_category?: string | null;
  handoff_method?: string | null;
  handoff_recipient?: string | null;
  // Staging + Bast worker config
  prod_branch?: string | null;
  staging_branch?: string | null;
  staging_url?: string | null;
  staging_auth_user?: string | null;
  staging_auth_password?: string | null;
  bast_enabled?: boolean;
  auto_deploy?: boolean;
  tier?: 1 | 2 | 3;
  update_window?: 'off_hours' | 'any_time';
}

export interface SiteListResponse {
  sites: SiteWithRelations[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Domain types
export type DomainOwnership = 'indelible' | 'client';

export interface Domain {
  id: string;
  name: string;
  site_id: string | null; // Nullable - domain can exist without being linked to a site
  registrar: string | null;
  expires_at: string | null;
  is_primary: boolean;
  // Ownership & DNS
  registered_by: DomainOwnership | null;
  dns_provider_id: string | null;
  dns_managed_by: DomainOwnership | null;
  notes: string | null;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface DomainWithRelations extends Domain {
  site?: { id: string; name: string; client?: { id: string; name: string } };
  dns_provider?: { id: string; name: string } | null;
}

export interface CreateDomainInput {
  name: string;
  site_id?: string | null; // Optional - domain can exist without a site
  registrar?: string;
  expires_at?: string;
  is_primary?: boolean;
  registered_by?: DomainOwnership | null;
  dns_provider_id?: string | null;
  dns_managed_by?: DomainOwnership | null;
  notes?: string;
}

export interface UpdateDomainInput {
  name?: string;
  site_id?: string | null; // Can link/unlink from sites
  registrar?: string | null;
  expires_at?: string | null;
  is_primary?: boolean;
  registered_by?: DomainOwnership | null;
  dns_provider_id?: string | null;
  dns_managed_by?: DomainOwnership | null;
  notes?: string | null;
}

export interface DomainListResponse {
  domains: DomainWithRelations[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Ware types
export type WareType = 'commission' | 'charter';
export type CharterBillingPeriod = 'monthly' | 'annually';

export interface Ware {
  id: string;
  name: string;
  description: string | null;
  type: WareType;
  charter_billing_period: CharterBillingPeriod | null;
  base_price: number | null;
  price_tiers: any | null;
  contract_language: string | null;
  default_schedule: any | null;
  recipe_id: string | null;
  sort_order: number;
  is_active: boolean;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface WareWithRelations extends Ware {
  recipe?: { id: string; name: string } | null;
  line_items_count?: number;
}

export interface CreateWareInput {
  name: string;
  type: WareType;
  description?: string;
  charter_billing_period?: CharterBillingPeriod;
  base_price?: number;
  price_tiers?: any;
  contract_language?: string;
  default_schedule?: any;
  recipe_id?: string;
  sort_order?: number;
  is_active?: boolean;
}

export interface UpdateWareInput {
  name?: string;
  type?: WareType;
  description?: string | null;
  charter_billing_period?: CharterBillingPeriod | null;
  base_price?: number | null;
  price_tiers?: any | null;
  contract_language?: string | null;
  default_schedule?: any | null;
  recipe_id?: string | null;
  sort_order?: number;
  is_active?: boolean;
}

export interface WareListResponse {
  wares: WareWithRelations[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Accord types
export type AccordStatus = 'lead' | 'meeting' | 'proposal' | 'contract' | 'signed' | 'active' | 'lost';

export interface Accord {
  id: string;
  name: string;
  status: AccordStatus;
  client_id: string | null;
  owner_id: string;
  lead_name: string | null;
  lead_business_name: string | null;
  lead_email: string | null;
  lead_phone: string | null;
  lead_notes: string | null;
  notes: string | null;
  rejection_reason: string | null;
  payment_confirmed: boolean;
  payment_confirmed_at: string | null;
  total_value: number | null;
  entered_current_status_at: string;
  lost_at: string | null;
  signed_at: string | null;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface AccordCharterItem {
  id: string;
  accord_id: string;
  ware_id: string;
  ware?: { id: string; name: string; type: WareType };
  name_override: string | null;
  price_tier: string | null;
  base_price: number;
  discount_type: 'percent' | 'flat' | null;
  discount_value: number | null;
  final_price: number;
  billing_period: 'monthly' | 'annually';
  duration_months: number;
  total_contract_value: number;
  charter_id: string | null;
  contract_language_override: string | null;
  addendum_id: string | null;
  sort_order: number;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface AccordCommissionItem {
  id: string;
  accord_id: string;
  ware_id: string;
  ware?: { id: string; name: string; type: WareType };
  name_override: string | null;
  estimated_price: number | null;
  project_id: string | null;
  project?: { id: string; name: string; budget_amount: number | null } | null;
  discount_type: 'percent' | 'flat' | null;
  discount_value: number | null;
  final_price: number | null;
  contract_language_override: string | null;
  addendum_id: string | null;
  sort_order: number;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface AccordKeepItem {
  id: string;
  accord_id: string;
  site_id: string | null;
  site?: { id: string; name: string; url: string | null } | null;
  site_name_placeholder: string | null;
  domain_name: string | null;
  hosting_plan_id: string | null;
  hosting_plan?: { id: string; name: string; rate: number } | null;
  maintenance_plan_id: string | null;
  maintenance_plan?: { id: string; name: string; rate: number } | null;
  hosting_price: number | null;
  hosting_discount_type: 'percent' | 'flat' | null;
  hosting_discount_value: number | null;
  hosting_final_price: number | null;
  maintenance_price: number | null;
  maintenance_discount_type: 'percent' | 'flat' | null;
  maintenance_discount_value: number | null;
  maintenance_final_price: number | null;
  monthly_total: number | null;
  is_client_hosted: boolean;
  contract_language_override: string | null;
  addendum_id: string | null;
  sort_order: number;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface AccordWithRelations extends Accord {
  client?: { id: string; name: string; status: string } | null;
  owner?: { id: string; name: string; email: string; avatar_url: string | null };
  charter_items?: AccordCharterItem[];
  commission_items?: AccordCommissionItem[];
  keep_items?: AccordKeepItem[];
  charter_items_count?: number;
  commission_items_count?: number;
  keep_items_count?: number;
  mrr?: number;
  total_project_value?: number | null;
  total_contract_value?: number | null;
}

export interface CreateAccordInput {
  name: string;
  client_id?: string;
  owner_id?: string;
  lead_name?: string;
  lead_business_name?: string;
  lead_email?: string;
  lead_phone?: string;
  lead_notes?: string;
  status?: AccordStatus;
}

export interface UpdateAccordInput {
  name?: string;
  client_id?: string | null;
  owner_id?: string;
  lead_name?: string | null;
  lead_business_name?: string | null;
  lead_email?: string | null;
  lead_phone?: string | null;
  lead_notes?: string | null;
  notes?: string | null;
  rejection_reason?: string | null;
  payment_confirmed?: boolean;
}

export interface AccordListResponse {
  accords: AccordWithRelations[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Proposal types
export type ProposalStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'changes_requested';

export interface Proposal {
  id: string;
  accord_id: string;
  version: number;
  content: string;
  status: ProposalStatus;
  pricing_snapshot: any;
  sent_at: string | null;
  client_responded_at: string | null;
  client_note: string | null;
  portal_token: string | null;
  portal_token_expires_at: string | null;
  created_by_id: string;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProposalWithRelations extends Proposal {
  accord?: { id: string; name: string; status: AccordStatus };
  created_by?: { id: string; name: string; email: string };
}

export interface CreateProposalInput {
  content?: string;
}

export interface UpdateProposalInput {
  content?: string;
  pricing_snapshot?: any;
}

export interface ProposalListResponse {
  proposals: ProposalWithRelations[];
  total: number;
}

// MSA types
export interface MsaVersion {
  id: string;
  version: string;
  content: string;
  effective_date: string;
  is_current: boolean;
  change_summary: string | null;
  created_by_id: string;
  created_at: string;
  updated_at: string;
}

export interface MsaVersionWithRelations extends MsaVersion {
  created_by?: { id: string; name: string; email: string };
  signatures_count?: number;
}

export interface CreateMsaVersionInput {
  version: string;
  content: string;
  effective_date: string;
  is_current?: boolean;
  change_summary?: string;
}

export interface UpdateMsaVersionInput {
  version?: string;
  content?: string;
  effective_date?: string;
  is_current?: boolean;
  change_summary?: string;
}

export interface MsaVersionListResponse {
  msa_versions: MsaVersionWithRelations[];
  total: number;
}

// Client MSA Signature
export interface ClientMsaSignature {
  id: string;
  client_id: string;
  msa_version_id: string;
  signed_at: string;
  signer_name: string;
  signer_email: string;
  signer_ip: string | null;
  signer_user_agent: string | null;
  portal_token: string | null;
  created_at: string;
}

export interface ClientMsaSignatureWithRelations extends ClientMsaSignature {
  client?: { id: string; name: string };
  msa_version?: { id: string; version: string };
}

// Contract types
export type ContractStatus = 'draft' | 'sent' | 'signed';

export interface Contract {
  id: string;
  accord_id: string;
  version: number;
  content: string;
  msa_version_id: string;
  status: ContractStatus;
  pricing_snapshot: any;
  sent_at: string | null;
  signed_at: string | null;
  signer_name: string | null;
  signer_email: string | null;
  signer_ip: string | null;
  signer_user_agent: string | null;
  content_snapshot: string | null;
  portal_token: string | null;
  portal_token_expires_at: string | null;
  created_by_id: string;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface ContractWithRelations extends Contract {
  accord?: { id: string; name: string; status: AccordStatus };
  msa_version?: { id: string; version: string };
  created_by?: { id: string; name: string; email: string };
}

export interface CreateContractInput {
  msa_version_id: string;
  content?: string;
}

export interface UpdateContractInput {
  content?: string;
}

export interface ContractListResponse {
  contracts: ContractWithRelations[];
  total: number;
}

// Charter types
export type CharterStatus = 'active' | 'paused' | 'cancelled';

export interface Charter {
  id: string;
  name: string;
  client_id: string;
  accord_id: string | null;
  status: CharterStatus;
  billing_period: CharterBillingPeriod;
  budget_hours: number | null;
  hourly_rate: number | null;
  budget_amount: number | null;
  start_date: string;
  end_date: string | null;
  paused_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  created_by_id: string;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface CharterWareItem {
  id: string;
  charter_id: string;
  ware_id: string;
  ware?: { id: string; name: string; type: WareType };
  price: number;
  is_active: boolean;
  deactivated_at: string | null;
  addendum_id: string | null;
  scheduled_tasks?: CharterScheduledTaskItem[];
  created_at: string;
  updated_at: string;
}

export type RecurringKind = 'citadel_task' | 'machine_job' | 'engine';

/** A recurring work record (design.md 2.5). A charter's scheduled tasks are these rows. */
export interface RecurringWorkItem {
  id: string;
  kind: RecurringKind;
  title: string | null;
  charter_id: string | null;
  charter?: { id: string; name: string } | null;
  charter_ware_id: string | null;
  sop_id: string | null;
  sop?: { id: string; title: string } | null;
  cadence: string | null;
  schedule_text: string | null;
  cron_expr: string | null;
  job_key: string | null;
  source_kind: string | null;
  source_id: string | null;
  owner_id: string | null;
  owner?: { id: string; name: string } | null;
  produces: string | null;
  client_id: string | null;
  client?: { id: string; name: string } | null;
  site_id: string | null;
  site?: { id: string; name: string } | null;
  initiative_id: string | null;
  initiative?: { id: string; name: string } | null;
  is_plumbing: boolean;
  last_run_at: string | null;
  last_run_ok: boolean | null;
  last_run_note: string | null;
  next_run_at: string | null;
  paused_on_purpose: boolean;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  usage_week_tokens?: number | null;
  usage_month_tokens?: number | null;
  usage_week_usd?: number | null;
  usage_month_usd?: number | null;
  /** Percent of the weekly Claude limit. */
  usage_week_share?: number | null;
  usage_state?: 'measured' | 'unmeasured' | 'no_claude' | null;
  usage_note?: string | null;
  usage_updated_at?: string | null;
  destinations?: string[] | null;
  destination_note?: string | null;
  file_only?: boolean;
  last_used_at?: string | null;
  last_used_signal?: string | null;
  priority?: 'normal' | 'low';
  /** Keep, Cut or Make weekly (weekly = make it run once a week), with who and when. Never a schedule change. */
  mike_pick?: 'keep' | 'cut' | 'weekly' | null;
  mike_pick_at?: string | null;
  mike_pick_by?: { id: string; name: string } | null;
  /** The worker card a Cut or Make weekly pick filed. */
  pick_task?: { id: string; title: string; status: string } | null;
  /** The pick's card exists and is not done or abandoned: another Cut or Make weekly would file nothing. */
  pick_card_open?: boolean;
}

/** The charter screens' name for the same row. */
export type CharterScheduledTaskItem = RecurringWorkItem;

export interface CharterCommissionItem {
  id: string;
  charter_id: string;
  commission_id: string;
  commission?: { id: string; name: string; status: string };
  allocated_hours_per_period: number | null;
  start_period: string;
  end_period: string | null;
  is_active: boolean;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CharterWithRelations extends Charter {
  client?: { id: string; name: string; status: string };
  accord?: { id: string; name: string; status: string } | null;
  created_by?: { id: string; name: string };
  charter_wares?: CharterWareItem[];
  scheduled_tasks?: CharterScheduledTaskItem[];
  charter_commissions?: CharterCommissionItem[];
  tasks_count?: number;
}

export interface CreateCharterInput {
  name: string;
  client_id: string;
  accord_id?: string;
  billing_period: CharterBillingPeriod;
  budget_hours?: number;
  hourly_rate?: number;
  budget_amount?: number;
  start_date: string;
  end_date?: string;
}

export interface UpdateCharterInput {
  name?: string;
  accord_id?: string | null;
  billing_period?: CharterBillingPeriod;
  budget_hours?: number | null;
  hourly_rate?: number | null;
  budget_amount?: number | null;
  start_date?: string;
  end_date?: string | null;
}

export interface CharterListResponse {
  charters: CharterWithRelations[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Reference data types
export interface HostingPlan {
  id: string;
  name: string;
  rate: number;
  agency_rate: number | null;
  monthly_cost: number | null;
  vendor_plan: string | null;
  details: string | null;
  is_active: boolean;
  sites_count?: number;
  created_at?: string;
  updated_at?: string;
}

export interface CreateHostingPlanInput {
  name: string;
  rate: number;
  agency_rate?: number | null;
  monthly_cost?: number | null;
  vendor_plan?: string | null;
  details?: string | null;
  is_active?: boolean;
}

export interface UpdateHostingPlanInput extends Partial<CreateHostingPlanInput> {}

export interface HostingPlanListResponse {
  hosting_plans: HostingPlan[];
}

export type MaintenanceFrequency = 'monthly' | 'bi_monthly' | 'quarterly' | 'semi_annually' | 'annually';

export interface MaintenancePlanSop {
  id: string;
  title: string;
  sort_order: number;
}

export interface MaintenancePlan {
  id: string;
  name: string;
  rate: number;
  agency_rate: number | null;
  hours: number | null;
  details: string | null;
  frequency: MaintenanceFrequency;
  is_active: boolean;
  sites_count?: number;
  sops_count?: number;
  sop_ids?: string[];
  sops?: MaintenancePlanSop[];
  created_at?: string;
  updated_at?: string;
}

export interface CreateMaintenancePlanInput {
  name: string;
  rate: number;
  agency_rate?: number | null;
  hours?: number | null;
  details?: string | null;
  frequency?: MaintenanceFrequency;
  is_active?: boolean;
  sop_ids?: string[];
}

export interface UpdateMaintenancePlanInput extends Partial<CreateMaintenancePlanInput> {}

export interface MaintenancePlanListResponse {
  maintenance_plans: MaintenancePlan[];
}

export interface TeamFunction {
  id: string;
  name: string;
  primary_focus: string | null;
  sort_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface CreateFunctionInput {
  name: string;
  primary_focus?: string | null;
  sort_order?: number;
  is_active?: boolean;
}

export interface UpdateFunctionInput extends Partial<CreateFunctionInput> {}

export interface FunctionListResponse {
  functions: TeamFunction[];
}

// UserFunction - tracks which functions a user is qualified to perform
export interface UserFunction {
  id: string;
  user_id: string;
  function_id: string;
  function?: { id: string; name: string };
  is_primary: boolean;
  created_at?: string;
}

export interface UserFunctionWithDetails extends UserFunction {
  user?: { id: string; name: string; email: string };
}

export interface AddUserFunctionInput {
  function_id: string;
  is_primary?: boolean;
}

export interface Tool {
  id: string;
  name: string;
  category: string | null;
  url: string | null;
  description: string | null;
  license_key: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface CreateToolInput {
  name: string;
  category?: string | null;
  url?: string | null;
  description?: string | null;
  license_key?: string | null;
  is_active?: boolean;
}

export interface UpdateToolInput extends Partial<CreateToolInput> {}

export interface ToolListResponse {
  tools: Tool[];
  categories: string[];
}

// Addendum types
export type AddendumStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'changes_requested';

export interface Addendum {
  id: string;
  accord_id: string;
  version: number;
  title: string;
  description: string;
  contract_content: string;
  status: AddendumStatus;
  pricing_snapshot: any;
  changes: any;
  sent_at: string | null;
  client_responded_at: string | null;
  client_note: string | null;
  signed_at: string | null;
  signer_name: string | null;
  signer_email: string | null;
  content_snapshot: string | null;
  portal_token: string | null;
  portal_token_expires_at: string | null;
  is_override: boolean;
  override_reason: string | null;
  overridden_by_id: string | null;
  created_by_id: string;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface AddendumWithRelations extends Addendum {
  accord?: { id: string; name: string; status: AccordStatus };
  created_by?: { id: string; name: string; email: string };
  overridden_by?: { id: string; name: string } | null;
  charter_items?: AccordCharterItem[];
  commission_items?: AccordCommissionItem[];
  keep_items?: AccordKeepItem[];
}

export interface CreateAddendumInput {
  title: string;
  description: string;
  contract_content: string;
  changes: any;
  pricing_snapshot: any;
  is_override?: boolean;
  override_reason?: string;
}

export interface UpdateAddendumInput {
  title?: string;
  description?: string;
  contract_content?: string;
  changes?: any;
  pricing_snapshot?: any;
}

export interface AddendumListResponse {
  addendums: AddendumWithRelations[];
  total: number;
}

// Sales Automation Rule types
export type AutomationTriggerType = 'status_change' | 'time_based';
export type AutomationAssigneeRule = 'accord_owner' | 'meeting_attendees' | 'specific_user';

export interface TaskTemplate {
  title: string;
  description?: string;
  priority?: number;
  function_id?: string;
  due_offset_hours?: number;
}

export interface SalesAutomationRule {
  id: string;
  name: string;
  trigger_type: AutomationTriggerType;
  trigger_status: AccordStatus;
  trigger_from_status: AccordStatus | null;
  time_threshold_hours: number | null;
  action_type: string;
  task_template: TaskTemplate;
  assignee_rule: AutomationAssigneeRule;
  assignee_user_id: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface SalesAutomationRuleWithRelations extends SalesAutomationRule {
  assignee_user?: { id: string; name: string; email: string } | null;
}

export interface CreateAutomationRuleInput {
  name: string;
  trigger_type: AutomationTriggerType;
  trigger_status: AccordStatus;
  trigger_from_status?: AccordStatus;
  time_threshold_hours?: number;
  action_type?: string;
  task_template: TaskTemplate;
  assignee_rule: AutomationAssigneeRule;
  assignee_user_id?: string;
  is_active?: boolean;
  sort_order?: number;
}

export interface UpdateAutomationRuleInput {
  name?: string;
  trigger_type?: AutomationTriggerType;
  trigger_status?: AccordStatus;
  trigger_from_status?: AccordStatus | null;
  time_threshold_hours?: number | null;
  action_type?: string;
  task_template?: TaskTemplate;
  assignee_rule?: AutomationAssigneeRule;
  assignee_user_id?: string | null;
  is_active?: boolean;
  sort_order?: number;
}

export interface AutomationRuleListResponse {
  rules: SalesAutomationRuleWithRelations[];
  total: number;
}

// Meeting types
export interface Meeting {
  id: string;
  title: string;
  // project-record-citadel-changes.md section 0.2 (ruling 33) — nullable: a pre-signature
  // sales call has no Client record yet.
  client_id: string | null;
  meeting_date: string;
  summary: string | null;
  notes: string | null;
  transcript_url: string | null;
  recording_url: string | null;
  client_attendees: string | null;
  transcript_not_available: boolean;
  recording_not_available: boolean;
  created_by_id: string;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface MeetingAttendee {
  id: string;
  meeting_id: string;
  user_id: string;
  user?: { id: string; name: string; email: string };
  created_at: string;
}

export interface MeetingAssociation {
  id: string;
  meeting_id: string;
  created_at: string;
}

export interface MeetingAccordAssociation extends MeetingAssociation {
  accord_id: string;
  accord?: { id: string; name: string; status: AccordStatus };
}

export interface MeetingProjectAssociation extends MeetingAssociation {
  project_id: string;
  project?: { id: string; name: string };
}

export interface MeetingCharterAssociation extends MeetingAssociation {
  charter_id: string;
  charter?: { id: string; name: string };
}

export interface MeetingWithRelations extends Meeting {
  client?: { id: string; name: string; status: string } | null;
  created_by?: { id: string; name: string; email: string; avatar_url: string | null } | null;
  attendees?: MeetingAttendee[];
  meeting_accords?: MeetingAccordAssociation[];
  meeting_projects?: MeetingProjectAssociation[];
  meeting_charters?: MeetingCharterAssociation[];
  tasks?: { id: string; title: string; status: string; priority: number; assignee?: { id: string; name: string } | null }[];
  _count?: { tasks: number };
}

export interface CreateMeetingInput {
  title: string;
  client_id: string;
  meeting_date: string;
  summary?: string | null;
  notes?: string | null;
  transcript_url?: string | null;
  recording_url?: string | null;
  client_attendees?: string | null;
  attendee_ids?: string[];
  accord_ids?: string[];
  project_ids?: string[];
  charter_ids?: string[];
}

export interface UpdateMeetingInput {
  title?: string;
  client_id?: string;
  meeting_date?: string;
  summary?: string | null;
  notes?: string | null;
  transcript_url?: string | null;
  recording_url?: string | null;
  client_attendees?: string | null;
  transcript_not_available?: boolean;
  recording_not_available?: boolean;
}

export interface MeetingListResponse {
  meetings: MeetingWithRelations[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ============================================
// CLIENT CONTACTS (email-check authorization gate)
// ============================================

export interface ClientContact {
  id: string;
  client_id: string;
  name: string | null;
  email: string;
  role: string | null;
  pronouns: string | null;
  pronouns_source: 'stated' | 'signature' | 'assumed' | null;
  portal_role: PortalRole;
  can_initiate_work: boolean;
  is_primary: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientContactListResponse {
  contacts: ClientContact[];
}

export interface CreateClientContactInput {
  name?: string | null;
  email: string;
  role?: string | null;
  portal_role?: PortalRole;
  can_initiate_work?: boolean;
  is_primary?: boolean;
  notes?: string | null;
  pronouns?: string | null;
  pronouns_source?: 'stated' | 'signature' | 'assumed' | null;
}

export interface UpdateClientContactInput {
  name?: string | null;
  email?: string;
  role?: string | null;
  portal_role?: PortalRole;
  can_initiate_work?: boolean;
  is_primary?: boolean;
  notes?: string | null;
  pronouns?: string | null;
  pronouns_source?: 'stated' | 'signature' | 'assumed' | null;
}

// ============================================
// BRAND PROFILE (voice + branding storage)
// ============================================

export interface BrandProfile {
  id: string;
  client_id: string | null;
  site_id: string | null;
  voice_profile: unknown | null;
  figma_url: string | null;
  component_library_ref: string | null;
  brand_tokens: unknown | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type BrandSource = 'site' | 'client' | null;

export interface ResolvedBrandField {
  value: unknown;
  source: BrandSource;
}

export type ResolvedBrandProfile = Record<
  'voice_profile' | 'figma_url' | 'component_library_ref' | 'brand_tokens' | 'notes',
  ResolvedBrandField
>;

export interface ClientBrandProfileResponse {
  profile: BrandProfile | null;
}

export interface SiteBrandProfileResponse {
  profile: BrandProfile | null;
  inherited: BrandProfile | null;
  resolved: ResolvedBrandProfile;
}

export interface UpdateBrandProfileInput {
  voice_profile?: unknown | null;
  figma_url?: string | null;
  component_library_ref?: string | null;
  brand_tokens?: unknown | null;
  notes?: string | null;
}

// Client portal role (portal MVP A3); can_initiate_work is derived from it (owner and member = true).
export type PortalRole = 'owner' | 'member' | 'viewer' | 'none';
export type PortalVisibility = 'inherit' | 'restricted' | 'hidden';

// ============================================
// Retainer months (design.md 2.6)
// ============================================

export type RetainerMonthState = 'planning' | 'planned' | 'closed';

export interface RetainerMonthItemView {
  id: string;
  title: string;
  estimate_min_low: number;
  estimate_min_high: number;
  task_id: string | null;
  recurring_work_id: string | null;
  position: number;
  /** Counted time on the item's task, in minutes. */
  used_minutes: number;
}

export interface RetainerMonthView {
  id: string;
  charter_id: string;
  charter_name: string;
  client_id: string;
  client_name: string;
  /** "2026-12" */
  month: string;
  state: RetainerMonthState;
  hours_allotted: number;
  planning_task_id: string | null;
  /** When the month was drafted. */
  created_at?: string;
  planned_at: string | null;
  planned_by_id: string | null;
  note: string | null;
  used_minutes: number;
  outside_minutes: number;
  /** Client time on retainer-work tasks with no charter, when the client has two or more monthly charters. Not in used_minutes. */
  unassigned_minutes: number;
  frozen: boolean;
  outside: { id: string; title: string; minutes: number }[];
  items: RetainerMonthItemView[];
}

export interface RetainerMonthLine {
  id: string;
  month: string;
  state: RetainerMonthState;
  hours_allotted: number;
  used_minutes: number;
  outside_minutes: number;
}
