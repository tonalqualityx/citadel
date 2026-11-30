'use client';

import dynamic from 'next/dynamic';
import { notFound } from 'next/navigation';
import { Spinner } from '@/components/ui/spinner';
import { useAuth } from '@/lib/hooks/use-auth';
import { MIKE_USER_ID } from '@/lib/oracle/projects/gate-constants';
import type { QuestVersionSlug } from '../shared/quest-screen-logic';

/**
 * Picks the version a preview link names (spec 3.18). Each version loads on its own, so a link carries only its own
 * screen. The owner check runs again here for a session whose token had expired when the page was served.
 */

const loading = () => (
  <div className="flex min-h-[50vh] items-center justify-center">
    <Spinner size="lg" />
  </div>
);

const VERSIONS: Record<QuestVersionSlug, React.ComponentType> = {
  a: dynamic(() => import('./a/QuestHome').then((m) => m.QuestHome), { loading }),
  b: dynamic(() => import('./b/QuestHome').then((m) => m.QuestHome), { loading }),
  c: dynamic(() => import('./c/QuestHome').then((m) => m.QuestHome), { loading }),
  d: dynamic(() => import('./d/QuestHome').then((m) => m.QuestHome), { loading }),
};

export function QuestVersionPreview({ version }: { version: QuestVersionSlug }) {
  const { user, isLoading } = useAuth();
  if (isLoading || !user) return loading();
  if (user.id !== MIKE_USER_ID) notFound();
  const Version = VERSIONS[version];
  return <Version />;
}

export default QuestVersionPreview;
