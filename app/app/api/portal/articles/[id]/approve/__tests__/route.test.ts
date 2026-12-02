import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { AuthError } from '@/lib/api/errors';

// Stub only requireClientAuth (cookies/DB); assertClientScope runs for real so the cross-client
// scope gate is exercised end-to-end. recordArticleClientApproval is stubbed so this test isolates
// the route's own guards/status-advance from the (separately-tested) approval helper.
vi.mock('@/lib/services/client-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/services/client-auth')>();
  return { ...actual, requireClientAuth: vi.fn() };
});

vi.mock('@/lib/portal/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/portal/access')>();
  return {
    ...actual,
    loadPortalAccess: vi.fn(async () => ({ contactId: 'contact-1', clientId: 'client-acme', role: 'member' as const })),
  };
});

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    article: { findFirst: vi.fn(), update: vi.fn() },
  },
}));

vi.mock('@/lib/services/portal', () => ({
  recordArticleClientApproval: vi.fn(),
}));

import { POST } from '../route';
import { loadPortalAccess } from '@/lib/portal/access';
import { requireClientAuth } from '@/lib/services/client-auth';
import { recordArticleClientApproval } from '@/lib/services/portal';
import { prisma } from '@/lib/db/prisma';
import type { Mock } from 'vitest';
// The view-as guard has its own tests (lib/portal/__tests__/view-as*.test.ts); here it is a pass-through.
vi.mock('@/lib/portal/view-as-guard', () => ({ refuseIfViewAs: vi.fn(async () => null) }));

const mockAuth = requireClientAuth as Mock;
const mockFindFirst = prisma.article.findFirst as Mock;
const mockUpdate = prisma.article.update as Mock;
const mockRecord = recordArticleClientApproval as Mock;

function makeRequest(): NextRequest {
  return new NextRequest(new URL('http://localhost/api/portal/articles/art-1/approve'), {
    method: 'POST',
  });
}
const makeParams = (id = 'art-1') => ({ params: Promise.resolve({ id }) });

const articleRow = {
  id: 'art-1',
  status: 'in_review',
  client_id: 'client-acme',
  client_approved_at: null,
  body: 'The body.',
};

beforeEach(() => vi.clearAllMocks());

describe('POST /api/portal/articles/:id/approve', () => {
  it('401 when there is no client session', async () => {
    mockAuth.mockRejectedValue(new AuthError('Client authentication required', 401));
    const res = await POST(makeRequest(), makeParams());
    expect(res.status).toBe(401);
    expect(mockFindFirst).not.toHaveBeenCalled();
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it.each([
    ['revoked (deleted contact)', { role: 'none', revoked: true }],
    ['role none', { role: 'none' }],
  ])('404 for an existing in-review article when the contact is %s (access re-checked, article never loaded)', async (_label, access) => {
    mockAuth.mockResolvedValue({ clientId: 'client-acme', contactId: 'contact-1' });
    (loadPortalAccess as Mock).mockResolvedValueOnce({ contactId: 'contact-1', clientId: 'client-acme', ...access });
    mockFindFirst.mockResolvedValue({ id: 'art-1', status: 'in_review', client_id: 'client-acme', client_approved_at: null, body: 'x' });
    const res = await POST(makeRequest(), makeParams());
    expect(res.status).toBe(404);
    expect(mockFindFirst).not.toHaveBeenCalled();
  });

  it('404 when the article does not exist', async () => {
    mockAuth.mockResolvedValue({ clientId: 'client-acme', contactId: 'contact-1' });
    mockFindFirst.mockResolvedValue(null);
    const res = await POST(makeRequest(), makeParams());
    expect(res.status).toBe(404);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it('404 (not 403) for an internal draft — existence not leaked', async () => {
    mockAuth.mockResolvedValue({ clientId: 'client-acme', contactId: 'contact-1' });
    mockFindFirst.mockResolvedValue({ ...articleRow, status: 'drafting' });
    const res = await POST(makeRequest(), makeParams());
    expect(res.status).toBe(404);
  });

  it('403 when the article belongs to another client', async () => {
    mockAuth.mockResolvedValue({ clientId: 'client-other', contactId: 'contact-9' });
    mockFindFirst.mockResolvedValue(articleRow);
    const res = await POST(makeRequest(), makeParams());
    expect(res.status).toBe(403);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it('409 when the article is not in a reviewable stage', async () => {
    mockAuth.mockResolvedValue({ clientId: 'client-acme', contactId: 'contact-1' });
    mockFindFirst.mockResolvedValue({ ...articleRow, status: 'published' });
    const res = await POST(makeRequest(), makeParams());
    expect(res.status).toBe(409);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it('records approval (attributed to the acting contact) and advances status to approved', async () => {
    mockAuth.mockResolvedValue({ clientId: 'client-acme', contactId: 'contact-1' });
    mockFindFirst.mockResolvedValue(articleRow);
    mockRecord.mockResolvedValue({
      approved_at: new Date('2026-06-22T00:00:00Z'),
      contact_id: 'contact-1',
      already_approved: false,
    });
    mockUpdate.mockResolvedValue({});

    const res = await POST(makeRequest(), makeParams());
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload).toMatchObject({ status: 'approved', already_approved: false });

    expect(mockRecord).toHaveBeenCalledWith('art-1', 'contact-1');
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 'art-1' },
      data: { status: 'approved', status_changed_at: expect.any(Date) },
    });
  });

  it('is idempotent — an already-approved article re-confirms without churning status', async () => {
    mockAuth.mockResolvedValue({ clientId: 'client-acme', contactId: 'contact-1' });
    mockFindFirst.mockResolvedValue({
      ...articleRow,
      status: 'approved',
      client_approved_at: new Date('2026-06-20T00:00:00Z'),
    });
    mockRecord.mockResolvedValue({
      approved_at: new Date('2026-06-20T00:00:00Z'),
      contact_id: 'contact-prev',
      already_approved: true,
    });

    const res = await POST(makeRequest(), makeParams());
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.already_approved).toBe(true);
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
