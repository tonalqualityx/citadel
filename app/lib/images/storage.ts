import { createHash } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { isS3Configured, uploadToS3 } from '@/lib/services/s3';

/**
 * Where image files live (project 976f672f; spec 4.3). Public S3, the same bucket and helper as user avatars. Keys are
 * content addressed, so the same bytes give the same key and a repeat upload is harmless. Objects are never deleted here.
 * Without S3 (local dev) the file goes under public/uploads/images/ and the URL is /uploads/images/...
 */

export type ImageRecordType = 'clients' | 'sites' | 'projects';
export type ImageSlot = 'logo' | 'logo_dark' | 'thumbnail';

/** `images/<type>/<id>/<slot>-<first 16 hex of sha256>.<ext>` (uploadToS3 adds the `uploads/` prefix). */
export function imageKey(type: ImageRecordType, id: string, slot: ImageSlot, bytes: Buffer, ext: string): string {
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  return `images/${type}/${id}/${slot}-${hash}.${ext}`;
}

export async function storeImage(key: string, bytes: Buffer, contentType: string): Promise<string> {
  if (isS3Configured()) return uploadToS3(bytes, key, contentType);
  const path = join(process.cwd(), 'public', 'uploads', key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  return `/uploads/${key}`;
}
