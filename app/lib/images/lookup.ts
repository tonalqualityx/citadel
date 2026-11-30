import type { Prisma, PrismaClient } from '@prisma/client';
import { isIconName } from './icons';
import { tintFor } from './tint';

/**
 * The one image lookup (project 976f672f; spec 3.1, ~/Documents/projects/citadel-client-logos/architecture.md). Server only.
 *
 * Which picture a client, site, project or task shows, in Mike's fixed order, first hit wins:
 *   1. site logo, 2. client logo, 3. site thumbnail, 4. project icon, 5. client icon,
 *   6. the built-in default (Globe for a site with no client and no project, else Building2).
 * Deleted records give no picture. An icon name not in the icon list is skipped as if null.
 * `tint` is always set: from the client id, else the site id, else the project id.
 */

export type ImageKind = 'site_logo' | 'client_logo' | 'site_thumbnail' | 'icon';

export interface EntityImage {
  kind: ImageKind;
  /** Light-ground image (null when kind is 'icon'). */
  url: string | null;
  /** Dark-ground image when stored, else null. */
  url_dark: string | null;
  /** Icon list name when kind is 'icon', else null. */
  icon: string | null;
  /** CSS variable name for an icon's ground, e.g. '--logo-tint-3'. */
  tint: string;
  alt: string;
  /** The record that supplied it; null for the built-in default. */
  from: { type: 'site' | 'client' | 'project'; id: string } | null;
  /** True when no record had any picture and the built-in icon was used. */
  is_default: boolean;
}

export interface ImageRef {
  site_id?: string | null;
  client_id?: string | null;
  project_id?: string | null;
}

export interface SiteImageRow {
  id: string;
  name: string;
  is_deleted: boolean;
  client_id: string | null;
  logo_url: string | null;
  logo_dark_url: string | null;
  thumbnail_url: string | null;
}

export interface ClientImageRow {
  id: string;
  name: string;
  is_deleted: boolean;
  logo_url: string | null;
  logo_dark_url: string | null;
  icon: string | null;
}

export interface ProjectImageRow {
  id: string;
  name: string;
  is_deleted: boolean;
  site_id: string | null;
  client_id: string | null;
  icon: string | null;
}

export interface PickInput {
  site: SiteImageRow | null;
  client: ClientImageRow | null;
  project: ProjectImageRow | null;
}

export const SITE_IMAGE_SELECT = {
  id: true, name: true, is_deleted: true, client_id: true, logo_url: true, logo_dark_url: true, thumbnail_url: true,
} as const satisfies Prisma.SiteSelect;

export const CLIENT_IMAGE_SELECT = {
  id: true, name: true, is_deleted: true, logo_url: true, logo_dark_url: true, icon: true,
} as const satisfies Prisma.ClientSelect;

export const PROJECT_IMAGE_SELECT = {
  id: true, name: true, is_deleted: true, site_id: true, client_id: true, icon: true,
} as const satisfies Prisma.ProjectSelect;

const live = <T extends { is_deleted: boolean }>(row: T | null): T | null => (row && !row.is_deleted ? row : null);

/** Pure: the picture for one set of rows. Deleted rows count as absent. */
export function pickImage(input: PickInput): EntityImage {
  const site = live(input.site);
  const client = live(input.client);
  const project = live(input.project);
  const tintKey = input.client?.id ?? input.site?.id ?? input.project?.id ?? '';
  const tint = tintFor(tintKey);

  if (site?.logo_url) {
    return { kind: 'site_logo', url: site.logo_url, url_dark: site.logo_dark_url ?? null, icon: null, tint, alt: `${site.name} logo`, from: { type: 'site', id: site.id }, is_default: false };
  }
  if (client?.logo_url) {
    return { kind: 'client_logo', url: client.logo_url, url_dark: client.logo_dark_url ?? null, icon: null, tint, alt: `${client.name} logo`, from: { type: 'client', id: client.id }, is_default: false };
  }
  if (site?.thumbnail_url) {
    return { kind: 'site_thumbnail', url: site.thumbnail_url, url_dark: null, icon: null, tint, alt: `${site.name} home page`, from: { type: 'site', id: site.id }, is_default: false };
  }
  if (project && isIconName(project.icon)) {
    return { kind: 'icon', url: null, url_dark: null, icon: project.icon, tint, alt: `${project.name} icon`, from: { type: 'project', id: project.id }, is_default: false };
  }
  if (client && isIconName(client.icon)) {
    return { kind: 'icon', url: null, url_dark: null, icon: client.icon, tint, alt: `${client.name} icon`, from: { type: 'client', id: client.id }, is_default: false };
  }
  const siteOnly = !!site && !client && !project;
  const name = client?.name ?? site?.name ?? project?.name ?? null;
  return {
    kind: 'icon',
    url: null,
    url_dark: null,
    icon: siteOnly ? 'Globe' : 'Building2',
    tint,
    alt: name ? `${name} icon` : 'Default icon',
    from: null,
    is_default: true,
  };
}

type ImageDb = Pick<PrismaClient | Prisma.TransactionClient, 'site' | 'client' | 'project'>;

const ids = (values: (string | null | undefined)[]): string[] => [...new Set(values.filter((v): v is string => !!v))];

/**
 * One result per ref, in the same order. At most three queries whatever the number of refs: projects, then sites, then
 * clients. `site` = ref.site_id, else the project's site; `client` = ref.client_id, else the site's client, else the project's.
 */
export async function resolveImages(db: ImageDb, refs: readonly ImageRef[]): Promise<EntityImage[]> {
  if (refs.length === 0) return [];

  const projectIds = ids(refs.map((r) => r.project_id));
  const projects = projectIds.length
    ? await db.project.findMany({ where: { id: { in: projectIds } }, select: PROJECT_IMAGE_SELECT })
    : [];
  const projectById = new Map<string, ProjectImageRow>(projects.map((p) => [p.id, p]));

  const siteIdOf = (r: ImageRef): string | null => r.site_id ?? (r.project_id ? projectById.get(r.project_id)?.site_id ?? null : null);
  const siteIds = ids(refs.map(siteIdOf));
  const sites = siteIds.length
    ? await db.site.findMany({ where: { id: { in: siteIds } }, select: SITE_IMAGE_SELECT })
    : [];
  const siteById = new Map<string, SiteImageRow>(sites.map((s) => [s.id, s]));

  const clientIdOf = (r: ImageRef): string | null => {
    if (r.client_id) return r.client_id;
    const sid = siteIdOf(r);
    const fromSite = sid ? siteById.get(sid)?.client_id ?? null : null;
    if (fromSite) return fromSite;
    return r.project_id ? projectById.get(r.project_id)?.client_id ?? null : null;
  };
  const clientIds = ids(refs.map(clientIdOf));
  const clients = clientIds.length
    ? await db.client.findMany({ where: { id: { in: clientIds } }, select: CLIENT_IMAGE_SELECT })
    : [];
  const clientById = new Map<string, ClientImageRow>(clients.map((c) => [c.id, c]));

  return refs.map((r) => {
    const sid = siteIdOf(r);
    const cid = clientIdOf(r);
    return pickImage({
      project: r.project_id ? projectById.get(r.project_id) ?? null : null,
      site: sid ? siteById.get(sid) ?? null : null,
      client: cid ? clientById.get(cid) ?? null : null,
    });
  });
}

/** Convenience for a single ref. */
export async function resolveImage(db: ImageDb, ref: ImageRef): Promise<EntityImage> {
  const [image] = await resolveImages(db, [ref]);
  return image;
}
