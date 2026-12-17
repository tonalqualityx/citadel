'use client';

import { use } from 'react';
import { HubListView } from '@/components/domain/hub/HubListView';

export default function HubListPage({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = use(params);
  return <HubListView kind={decodeURIComponent(kind)} />;
}
