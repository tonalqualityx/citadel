'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { clientKeys, projectKeys, siteKeys } from '@/lib/api/query-keys';
import type { EntityImage } from '@/lib/images/lookup';
import type { IconChoice } from '@/lib/images/icons';

/** Client, site and project pictures (project 976f672f; spec 3.4 to 3.6, 3.9). */

export type ImageRecordType = 'clients' | 'sites' | 'projects';
export type ImageSlot = 'logo' | 'logo_dark';

export interface ImagePatch {
  icon?: string | null;
  clear?: ('logo' | 'thumbnail' | 'icon')[];
  request_fetch?: true;
}

export interface ImageResult {
  fields: Record<string, unknown>;
  image: EntityImage;
}

export const imageIconKeys = { all: ['image-icons'] as const };

export function useImageIcons(enabled = true) {
  return useQuery({
    queryKey: imageIconKeys.all,
    queryFn: () => apiClient.get<{ icons: IconChoice[] }>('/images/icons'),
    staleTime: 60 * 60 * 1000,
    enabled,
  });
}

function detailKey(type: ImageRecordType, id: string) {
  return type === 'clients' ? clientKeys.detail(id) : type === 'sites' ? siteKeys.detail(id) : projectKeys.detail(id);
}

function listKey(type: ImageRecordType) {
  return type === 'clients' ? clientKeys.lists() : type === 'sites' ? siteKeys.lists() : projectKeys.lists();
}

/** POST multipart to /api/images/:type/:id. Throws an Error whose message is the server's sentence. */
export async function uploadEntityImage(type: 'clients' | 'sites', id: string, slot: ImageSlot, file: File): Promise<ImageResult> {
  const form = new FormData();
  form.append('slot', slot);
  form.append('file', file);
  const res = await fetch(`/api/images/${type}/${id}`, { method: 'POST', body: form, credentials: 'include' });
  let data: Partial<ImageResult> & { error?: string } = {};
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok || !data.image) throw new Error(data.error || 'The upload did not go through');
  return data as ImageResult;
}

export function useImageActions(type: ImageRecordType, id: string) {
  const queryClient = useQueryClient();
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: detailKey(type, id) });
    queryClient.invalidateQueries({ queryKey: listKey(type) });
  };
  const upload = useMutation({
    mutationFn: ({ slot, file }: { slot: ImageSlot; file: File }) => uploadEntityImage(type as 'clients' | 'sites', id, slot, file),
    onSuccess: refresh,
  });
  const patch = useMutation({
    mutationFn: (body: ImagePatch) => apiClient.patch<ImageResult>(`/images/${type}/${id}`, body),
    onSuccess: refresh,
  });
  return { upload, patch };
}
