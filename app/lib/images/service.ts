import { z } from 'zod';
import { ImageSource } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { ApiError } from '@/lib/api/errors';
import { logUpdate } from '@/lib/services/activity';
import { validateUpload } from '@/lib/services/uploads';
import type { ImageCaller } from './access';
import { imageDimensions } from './dimensions';
import { CLIENT_IMAGE_FIELDS, PROJECT_IMAGE_FIELDS, SITE_IMAGE_FIELDS } from './fields';
import { isIconName } from './icons';
import { resolveImage, type EntityImage, type ImageRef } from './lookup';
import { imageKey, storeImage, type ImageRecordType, type ImageSlot } from './storage';

/**
 * The image routes' work (project 976f672f; spec 3.3 to 3.5, ~/Documents/projects/citadel-client-logos/architecture.md).
 * Rules kept here: a person's choice wins for good (an agent write over it is 409 person_choice); the logo pair moves
 * together (a new logo clears the dark version; a dark version needs a light one first); files are never deleted.
 */

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_LOGO_SIDE = 2000;
export const THUMBNAIL_SIZE = { width: 720, height: 450 } as const;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const ENTITY: Record<ImageRecordType, 'client' | 'site' | 'project'> = { clients: 'client', sites: 'site', projects: 'project' };

export function parseImageType(raw: string, allowed: readonly ImageRecordType[]): ImageRecordType {
  if (!(allowed as readonly string[]).includes(raw)) throw new ApiError('That kind of record has no pictures here', 400, 'bad_type');
  return raw as ImageRecordType;
}

const sourceOf = (caller: ImageCaller): ImageSource => (caller === 'person' ? ImageSource.person : ImageSource.agent);

function refFor(type: ImageRecordType, id: string): ImageRef {
  return type === 'clients' ? { client_id: id } : type === 'sites' ? { site_id: id } : { project_id: id };
}

type FieldsRow = Record<string, unknown> & { name: string; is_deleted: boolean };

async function readFields(type: ImageRecordType, id: string): Promise<FieldsRow | null> {
  if (type === 'clients') return prisma.client.findUnique({ where: { id }, select: { name: true, is_deleted: true, ...CLIENT_IMAGE_FIELDS } });
  if (type === 'sites') return prisma.site.findUnique({ where: { id }, select: { name: true, is_deleted: true, client_id: true, ...SITE_IMAGE_FIELDS } });
  return prisma.project.findUnique({ where: { id }, select: { name: true, is_deleted: true, ...PROJECT_IMAGE_FIELDS } });
}

async function loadLive(type: ImageRecordType, id: string): Promise<FieldsRow> {
  const row = await readFields(type, id);
  if (!row || row.is_deleted) throw new ApiError('Record not found', 404, 'not_found');
  return row;
}

function strip(row: FieldsRow): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { name, is_deleted, client_id, ...fields } = row;
  return fields;
}

async function result(type: ImageRecordType, id: string): Promise<{ fields: Record<string, unknown>; image: EntityImage }> {
  const row = await loadLive(type, id);
  return { fields: strip(row), image: await resolveImage(prisma, refFor(type, id)) };
}

/** Updates one client or site with a where clause; returns the number of rows changed. */
async function updateWhere(type: 'clients' | 'sites', where: Record<string, unknown>, data: Record<string, unknown>): Promise<number> {
  const res = type === 'clients'
    ? await prisma.client.updateMany({ where: where as never, data: data as never })
    : await prisma.site.updateMany({ where: where as never, data: data as never });
  return res.count;
}

async function updateAny(type: ImageRecordType, where: Record<string, unknown>, data: Record<string, unknown>): Promise<number> {
  if (type === 'projects') return (await prisma.project.updateMany({ where: where as never, data: data as never })).count;
  return updateWhere(type, where, data);
}

const personChoice = () => new ApiError('A person chose this picture, so an agent cannot change it', 409, 'person_choice');
const NOT_PERSON = { OR: [{ logo_source: null }, { logo_source: ImageSource.agent }] };
const ICON_NOT_PERSON = { OR: [{ icon_source: null }, { icon_source: ImageSource.agent }] };

// ---------------------------------------------------------------------------------------------------------------------
// 3.4 Upload an image into a slot
// ---------------------------------------------------------------------------------------------------------------------

export interface UploadInput {
  type: 'clients' | 'sites';
  id: string;
  slot: string;
  name: string;
  bytes: Buffer;
  sourceUrl: string | null;
}

export async function uploadImage(userId: string, caller: ImageCaller, input: UploadInput) {
  const { type, id } = input;
  const slot = input.slot as ImageSlot;
  if (!['logo', 'logo_dark', 'thumbnail'].includes(slot)) throw new ApiError('Slot must be logo, logo_dark or thumbnail', 400, 'bad_slot');
  if (slot === 'thumbnail' && (type !== 'sites' || caller !== 'agent')) throw new ApiError('Only an agent can attach a site thumbnail', 400, 'bad_slot');
  if (input.sourceUrl !== null && input.sourceUrl.length > 1000) throw new ApiError('source_url is too long', 400, 'bad_source_url');

  const row = await loadLive(type, id);
  const isLogo = slot === 'logo' || slot === 'logo_dark';
  if (isLogo && caller === 'agent' && row.logo_source === ImageSource.person) throw personChoice();
  if (slot === 'logo_dark' && !row.logo_url) throw new ApiError('Upload the light-ground logo first', 409, 'needs_light_logo');

  const checked = validateUpload(input.bytes, input.name);
  if (!checked.ok && checked.status === 413) throw new ApiError('That image is too large. The limit is 2 MB.', 413, 'too_large');
  if (!checked.ok || !IMAGE_TYPES.has(checked.file.content_type)) throw new ApiError('The picture must be a PNG, JPEG or WebP image', 415, 'bad_image');
  if (input.bytes.length > MAX_IMAGE_BYTES) throw new ApiError('That image is too large. The limit is 2 MB.', 413, 'too_large');
  const dims = imageDimensions(input.bytes, checked.file.content_type);
  if (!dims) throw new ApiError('The image size could not be read', 400, 'bad_size');
  if (slot === 'thumbnail') {
    if (dims.width !== THUMBNAIL_SIZE.width || dims.height !== THUMBNAIL_SIZE.height) throw new ApiError('A thumbnail must be exactly 720 by 450 pixels', 400, 'bad_size');
  } else if (dims.width > MAX_LOGO_SIDE || dims.height > MAX_LOGO_SIDE || dims.width < 1 || dims.height < 1) {
    throw new ApiError('A logo can be at most 2000 pixels on each side', 400, 'bad_size');
  }

  const url = await storeImage(imageKey(type, id, slot, input.bytes, checked.file.ext), input.bytes, checked.file.content_type);
  const source = sourceOf(caller);
  const guard = caller === 'agent' && isLogo ? NOT_PERSON : {};
  let data: Record<string, unknown>;
  let where: Record<string, unknown> = { id, is_deleted: false, ...guard };
  if (slot === 'logo') {
    data = { logo_url: url, logo_dark_url: null, logo_source: source, logo_source_url: caller === 'agent' ? input.sourceUrl : null };
  } else if (slot === 'logo_dark') {
    data = { logo_dark_url: url, logo_source: source };
    where = { ...where, logo_url: { not: null } };
  } else {
    data = { thumbnail_url: url, thumbnail_taken_at: new Date() };
  }
  const changed = await updateWhere(type, where, data);
  if (changed === 0) {
    // The record moved between the read and the write: say which rule stopped it.
    const now = await loadLive(type, id);
    if (isLogo && caller === 'agent' && now.logo_source === ImageSource.person) throw personChoice();
    if (slot === 'logo_dark' && !now.logo_url) throw new ApiError('Upload the light-ground logo first', 409, 'needs_light_logo');
    throw new ApiError('The picture could not be saved', 409, 'conflict');
  }
  const before = slot === 'logo' ? row.logo_url : slot === 'logo_dark' ? row.logo_dark_url : row.thumbnail_url;
  await logUpdate(userId, ENTITY[type], id, row.name, { [`${slot}_url`]: { from: before ?? null, to: url } });
  return result(type, id);
}

// ---------------------------------------------------------------------------------------------------------------------
// 3.5 Icon, clear, copy, request
// ---------------------------------------------------------------------------------------------------------------------

export const patchBodySchema = z
  .object({
    icon: z.string().max(40).nullable().optional(),
    clear: z.array(z.enum(['logo', 'thumbnail', 'icon'])).min(1).max(3).optional(),
    logo_from_site: z.string().uuid().optional(),
    request_fetch: z.literal(true).optional(),
    fetch_result: z
      .object({
        status: z.enum(['ok', 'no_url', 'unreachable', 'no_logo', 'failed']),
        note: z.string().nullable().optional(),
        requested_at_seen: z.string().datetime({ offset: true }).nullable(),
      })
      .optional(),
  })
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'Send at least one change' });

export type PatchBody = z.infer<typeof patchBodySchema>;

const badField = (msg: string) => new ApiError(msg, 400, 'bad_field');
const personOnly = () => new ApiError('Only a person can do that', 403, 'person_only');
const agentOnly = () => new ApiError('Only an agent can do that', 403, 'agent_only');

export async function patchImages(userId: string, caller: ImageCaller, type: ImageRecordType, id: string, body: PatchBody) {
  // Check every key before writing anything.
  if (body.icon !== undefined) {
    if (type === 'sites') throw badField('Sites carry no icon; set it on the client');
    if (body.icon !== null && !isIconName(body.icon)) throw new ApiError('That icon is not in the icon list', 400, 'bad_icon');
  }
  if (body.clear) {
    if (caller !== 'person') throw personOnly();
    for (const c of body.clear) {
      if (c === 'logo' && type === 'projects') throw badField('Projects carry no logo');
      if (c === 'thumbnail' && type !== 'sites') throw badField('Only sites carry a thumbnail');
      if (c === 'icon' && type === 'sites') throw badField('Sites carry no icon');
    }
  }
  if (body.logo_from_site !== undefined) {
    if (caller !== 'agent') throw agentOnly();
    if (type !== 'clients') throw badField('A logo is copied from a site onto its client only');
  }
  if (body.request_fetch && type === 'projects') throw badField('Projects are not fetched');
  if (body.fetch_result) {
    if (caller !== 'agent') throw agentOnly();
    if (type === 'projects') throw badField('Projects are not fetched');
  }

  const row = await loadLive(type, id);
  const source = sourceOf(caller);
  const changes: Record<string, { from: unknown; to: unknown }> = {};

  if (body.icon !== undefined) {
    if (caller === 'agent' && row.icon_source === ImageSource.person) throw personChoice();
    const guard = caller === 'agent' ? ICON_NOT_PERSON : {};
    const n = await updateAny(type, { id, ...guard }, { icon: body.icon, icon_source: source });
    if (n === 0) throw personChoice();
    changes.icon = { from: row.icon ?? null, to: body.icon };
  }

  if (body.logo_from_site !== undefined) {
    if (row.logo_source === ImageSource.person) throw personChoice();
    const site = await prisma.site.findUnique({
      where: { id: body.logo_from_site },
      select: { client_id: true, is_deleted: true, logo_url: true, logo_dark_url: true, logo_source_url: true },
    });
    if (!site || site.is_deleted || site.client_id !== id || !site.logo_url) {
      throw new ApiError('That site does not belong to this client or has no logo', 400, 'bad_site');
    }
    const n = await updateWhere('clients', { id, ...NOT_PERSON }, {
      logo_url: site.logo_url, logo_dark_url: site.logo_dark_url, logo_source_url: site.logo_source_url, logo_source: ImageSource.agent,
    });
    if (n === 0) throw personChoice();
    changes.logo_url = { from: row.logo_url ?? null, to: site.logo_url };
  }

  if (body.clear) {
    const data: Record<string, unknown> = {};
    for (const c of body.clear) {
      if (c === 'logo') {
        Object.assign(data, { logo_url: null, logo_dark_url: null, logo_source_url: null, logo_source: ImageSource.person });
        changes.logo_url = { from: row.logo_url ?? null, to: null };
      } else if (c === 'thumbnail') {
        Object.assign(data, { thumbnail_url: null, thumbnail_taken_at: null });
        changes.thumbnail_url = { from: row.thumbnail_url ?? null, to: null };
      } else {
        Object.assign(data, { icon: null, icon_source: null });
        changes.icon = { from: row.icon ?? null, to: null };
      }
    }
    await updateAny(type, { id }, data);
  }

  if (body.request_fetch) {
    const now = new Date();
    await updateWhere(type as 'clients' | 'sites', { id }, { image_fetch_requested_at: now });
    changes.image_fetch_requested_at = { from: row.image_fetch_requested_at ?? null, to: now.toISOString() };
  }

  if (body.fetch_result) {
    const fr = body.fetch_result;
    const seen = fr.requested_at_seen === null ? null : new Date(fr.requested_at_seen);
    const base = {
      image_fetched_at: new Date(),
      image_fetch_status: fr.status,
      image_fetch_note: fr.note ? fr.note.slice(0, 500) : null,
    };
    // Compare and set: the stamp is cleared only when it still equals what the fetcher saw, so a newer stamp survives.
    const cleared = await updateWhere(type as 'clients' | 'sites', { id, image_fetch_requested_at: seen }, { ...base, image_fetch_requested_at: null });
    if (cleared === 0) await updateWhere(type as 'clients' | 'sites', { id }, base);
    changes.image_fetch_status = { from: row.image_fetch_status ?? null, to: fr.status };
  }

  await logUpdate(userId, ENTITY[type], id, row.name, changes);
  return result(type, id);
}

// ---------------------------------------------------------------------------------------------------------------------
// 3.3 What the fetcher works from
// ---------------------------------------------------------------------------------------------------------------------

export const targetsQuerySchema = z.object({
  requested: z.enum(['0', '1']).optional(),
  type: z.enum(['client', 'site', 'project']).optional(),
  id: z.string().uuid().optional(),
});

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export function siteUrls(site: { url: string | null; domains: { name: string; is_primary: boolean }[] }): string[] {
  const out: string[] = [];
  const push = (u: string | null | undefined) => {
    const v = (u ?? '').trim();
    if (v && !out.includes(v)) out.push(v);
  };
  push(site.url);
  const toUrl = (name: string) => {
    const n = name.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    return n ? `https://${n}` : null;
  };
  for (const d of site.domains.filter((x) => x.is_primary)) push(toUrl(d.name));
  for (const d of site.domains.filter((x) => !x.is_primary)) push(toUrl(d.name));
  return out;
}

export async function listTargets(query: z.infer<typeof targetsQuerySchema>) {
  const requested = query.requested === '1';
  const want = (t: 'client' | 'site' | 'project') => (query.type ? query.type === t : t !== 'project');
  const idWhere = query.id ? { id: query.id } : {};
  const reqWhere = requested ? { image_fetch_requested_at: { not: null } } : {};

  const sites = want('site')
    ? await prisma.site.findMany({
        where: { is_deleted: false, ...idWhere, ...reqWhere },
        orderBy: { created_at: 'asc' },
        select: {
          id: true, name: true, client_id: true, url: true,
          logo_url: true, logo_dark_url: true, logo_source: true, thumbnail_url: true,
          image_fetch_requested_at: true, image_fetched_at: true, image_fetch_status: true,
          domains: { where: { is_deleted: false }, orderBy: { created_at: 'asc' }, select: { name: true, is_primary: true } },
        },
      })
    : [];

  const clients = want('client')
    ? await prisma.client.findMany({
        where: { is_deleted: false, ...idWhere, ...reqWhere },
        orderBy: { created_at: 'asc' },
        select: {
          id: true, name: true, type: true, status: true, email: true, notes: true,
          logo_url: true, logo_dark_url: true, logo_source: true, icon: true, icon_source: true,
          image_fetch_requested_at: true, image_fetched_at: true, image_fetch_status: true,
          sites: { where: { is_deleted: false }, orderBy: { created_at: 'asc' }, select: { id: true } },
        },
      })
    : [];

  const projects = want('project') && !requested
    ? await prisma.project.findMany({
        where: { is_deleted: false, ...idWhere },
        orderBy: { created_at: 'asc' },
        select: { id: true, name: true, client_id: true, status: true, description: true, icon: true, icon_source: true },
      })
    : [];

  return {
    sites: sites.map((s) => ({
      id: s.id, name: s.name, client_id: s.client_id,
      urls: siteUrls(s),
      logo_url: s.logo_url, logo_dark_url: s.logo_dark_url, logo_source: s.logo_source,
      thumbnail_url: s.thumbnail_url,
      image_fetch_requested_at: iso(s.image_fetch_requested_at), image_fetched_at: iso(s.image_fetched_at), image_fetch_status: s.image_fetch_status,
    })),
    clients: clients.map((c) => ({
      id: c.id, name: c.name, type: c.type, status: c.status,
      email_domain: c.email && c.email.includes('@') ? c.email.split('@').pop()!.trim().toLowerCase() || null : null,
      notes_excerpt: c.notes ? c.notes.slice(0, 300) : null,
      site_ids: c.sites.map((s) => s.id),
      logo_url: c.logo_url, logo_dark_url: c.logo_dark_url, logo_source: c.logo_source,
      icon: c.icon, icon_source: c.icon_source,
      image_fetch_requested_at: iso(c.image_fetch_requested_at), image_fetched_at: iso(c.image_fetched_at), image_fetch_status: c.image_fetch_status,
    })),
    projects: projects.map((p) => ({
      id: p.id, name: p.name, client_id: p.client_id, status: p.status,
      description_excerpt: p.description ? p.description.slice(0, 300) : null,
      icon: p.icon, icon_source: p.icon_source,
    })),
  };
}
