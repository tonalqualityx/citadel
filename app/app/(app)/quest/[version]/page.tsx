import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { verifyAccessToken } from '@/lib/auth/jwt';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import { isQuestVersion } from '@/components/domain/quest-board/shared/quest-screen-logic';
import { QuestVersionPreview } from '@/components/domain/quest-board/versions/QuestVersionPreview';

/**
 * The Quest Board versions Mike chooses between (task e9886593; spec 3.18): /quest/a to /quest/d. Owner only: anyone else
 * gets the standard not-found page. A signed-in token that verifies and is not Mike's is refused here; a token that has
 * expired (the access cookie lasts 15 minutes) renders, so the client refresh runs, and the client gate and the owner-only
 * API refuse anyone else after it. Nothing here changes what any other user sees: the Overlook and today's home are untouched.
 */

export const metadata = { title: 'Quest Board' };

export default async function QuestVersionPage({ params }: { params: Promise<{ version: string }> }) {
  const { version } = await params;
  if (!isQuestVersion(version)) notFound();
  const token = (await cookies()).get('access_token');
  if (token) {
    let userId: string | null = null;
    try {
      userId = (await verifyAccessToken(token.value)).userId ?? null;
    } catch {
      userId = null;
    }
    if (userId && userId !== MIKE_USER_ID) notFound();
  }
  return <QuestVersionPreview version={version} />;
}
