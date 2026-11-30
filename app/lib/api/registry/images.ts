import type { ApiEndpoint } from './index';

/**
 * Client, site and project pictures (project 976f672f, task aacf1257; spec ~/Documents/projects/citadel-client-logos/architecture.md).
 * Callers: a staff session (admin, pm, tech) or the Bast key in the bast lane. Designers and other keys get 403.
 */

export const entityImageExample = {
  kind: 'site_logo|client_logo|site_thumbnail|icon',
  url: 'string|null (light-ground image; null for an icon)',
  url_dark: 'string|null (dark-ground image when stored)',
  icon: 'string|null (icon list name when kind is icon)',
  tint: 'string (CSS variable, --logo-tint-1 to --logo-tint-8)',
  alt: 'string',
  from: { type: 'site|client|project', id: 'uuid' },
  is_default: 'boolean (true when no record had a picture; from is then null)',
};

const logoFields = {
  logo_url: 'string|null',
  logo_dark_url: 'string|null',
  logo_source: 'agent|person|null',
  logo_source_url: 'string|null',
};
const fetchFields = {
  image_fetch_requested_at: 'ISO-8601|null',
  image_fetched_at: 'ISO-8601|null',
  image_fetch_status: 'ok|no_url|unreachable|no_logo|failed|null',
  image_fetch_note: 'string|null',
};

/** The raw picture columns on GET /api/clients/:id (and `fields` from the image routes on a client). */
export const clientImageFieldsExample = { ...logoFields, icon: 'string|null', icon_source: 'agent|person|null', ...fetchFields };
/** The raw picture columns on GET /api/sites/:id. */
export const siteImageFieldsExample = { ...logoFields, thumbnail_url: 'string|null', thumbnail_taken_at: 'ISO-8601|null', ...fetchFields };
/** The raw picture columns on GET /api/projects/:id. */
export const projectImageFieldsExample = { icon: 'string|null', icon_source: 'agent|person|null' };

const imageFieldsExample = { ...clientImageFieldsExample, thumbnail_url: 'string|null (sites)', thumbnail_taken_at: 'ISO-8601|null (sites)' };

const ORDER_NOTE = 'Order, first hit wins: site logo, client logo, site thumbnail, project icon, client icon, then the built-in default (Globe for a site with no client and no project, else Building2). Deleted records give no picture.';

export const imageEndpoints: ApiEndpoint[] = [
  {
    path: '/api/images/targets',
    group: 'images',
    methods: [
      {
        method: 'GET',
        summary: 'What the image fetcher works from: sites with candidate URLs, clients with their email domain and sites, projects on request. Staff session or Bast key.',
        auth: 'required',
        queryParams: [
          { name: 'requested', type: 'string', required: false, description: '1 = only rows with image_fetch_requested_at set (projects never have one)' },
          { name: 'type', type: 'string', required: false, description: 'client | site | project. Projects are returned only when type=project' },
          { name: 'id', type: 'uuid', required: false, description: 'One record' },
        ],
        responseExample: {
          sites: [{ id: 'uuid', name: 'string', client_id: 'uuid|null', urls: ['string (site.url, then https://<primary domain>, then other domains; never staging_url)'], logo_url: 'string|null', logo_dark_url: 'string|null', logo_source: 'agent|person|null', thumbnail_url: 'string|null', image_fetch_requested_at: 'ISO-8601|null', image_fetched_at: 'ISO-8601|null', image_fetch_status: 'string|null' }],
          clients: [{ id: 'uuid', name: 'string', type: 'string', status: 'string', email_domain: 'string|null', notes_excerpt: 'string|null (first 300 characters)', site_ids: ['uuid (oldest first)'], logo_url: 'string|null', logo_dark_url: 'string|null', logo_source: 'agent|person|null', icon: 'string|null', icon_source: 'agent|person|null', image_fetch_requested_at: 'ISO-8601|null', image_fetched_at: 'ISO-8601|null', image_fetch_status: 'string|null' }],
          projects: [{ id: 'uuid', name: 'string', client_id: 'uuid', status: 'string', description_excerpt: 'string|null', icon: 'string|null', icon_source: 'agent|person|null' }],
        },
        responseNotes: 'Deleted rows are never returned.',
      },
    ],
  },
  {
    path: '/api/images/icons',
    group: 'images',
    methods: [
      {
        method: 'GET',
        summary: 'The icon list (lucide-react names with a label and a few plain words each). The fetcher and the swap control read it here and keep no copy.',
        auth: 'required',
        responseExample: { icons: [{ name: 'Utensils', label: 'Knife and fork', words: ['restaurant', 'food', 'dining', 'catering'] }] },
      },
    ],
  },
  {
    path: '/api/images/resolve',
    group: 'images',
    methods: [
      {
        method: 'POST',
        summary: 'The picture for many records at once, in the same order as the refs. ' + ORDER_NOTE,
        auth: 'required',
        bodySchema: [
          { name: 'refs', type: 'object', required: true, description: '1 to 200 of { site_id?, client_id?, project_id? }, each with at least one id. For a task send its site_id, client_id and project_id' },
        ],
        responseExample: { images: [entityImageExample] },
        responseNotes: '400 bad_refs on an empty list, more than 200, or a ref with no id.',
      },
    ],
  },
  {
    path: '/api/images/:type/:id',
    group: 'images',
    methods: [
      {
        method: 'POST',
        summary: 'Upload a picture into a slot. type is clients or sites. Multipart. A person\'s upload marks the logo as a person\'s choice, which agents never overwrite.',
        auth: 'required',
        bodySchema: [
          { name: 'slot', type: 'string', required: true, description: 'logo | logo_dark | thumbnail (thumbnail: sites only, agent only). A logo upload clears the old dark version; logo_dark needs a logo first' },
          { name: 'file', type: 'file', required: true, description: 'PNG, JPEG or WebP, at most 2 MB; a logo at most 2000 px a side, a thumbnail exactly 720 x 450' },
          { name: 'source_url', type: 'string', required: false, description: 'Agent only, max 1000: where the logo came from' },
        ],
        responseExample: { fields: imageFieldsExample, image: entityImageExample },
        responseNotes: '201. Errors: 400 bad_type, bad_slot, bad_size; 404 not_found; 409 person_choice (an agent over a person\'s logo), needs_light_logo; 413 too_large; 415 bad_image (SVG, GIF, HEIC and anything else). Old files are never deleted.',
      },
      {
        method: 'PATCH',
        summary: 'Pick an icon, clear a picture, copy a site logo onto its client, ask for a fetch, or record a fetch result. type is clients, sites or projects.',
        auth: 'required',
        bodySchema: [
          { name: 'icon', type: 'string', required: false, description: 'Icon list name or null; clients and projects. 400 bad_icon if not in the list; 409 person_choice for an agent over a person\'s icon' },
          { name: 'clear', type: 'string[]', required: false, description: 'Person only: logo (both URLs null, source person: shows no logo and the fetcher leaves it), thumbnail (sites), icon (icon and source null, so the fetcher may pick again)' },
          { name: 'logo_from_site', type: 'uuid', required: false, description: 'Agent only, clients only: copy that site\'s logo pair onto the client. 400 bad_site when the site is not this client\'s or has no logo' },
          { name: 'request_fetch', type: 'boolean', required: false, description: 'true: stamp image_fetch_requested_at now (clients and sites)' },
          { name: 'fetch_result', type: 'object', required: false, description: 'Agent only, clients and sites: { status: ok|no_url|unreachable|no_logo|failed, note?, requested_at_seen: ISO-8601|null }. Clears the request stamp only if it still equals requested_at_seen' },
        ],
        responseExample: { fields: imageFieldsExample, image: entityImageExample },
        responseNotes: '200. 403 person_only / agent_only for a key its caller may not send; 400 bad_field for a key the record type does not carry.',
      },
    ],
  },
];
