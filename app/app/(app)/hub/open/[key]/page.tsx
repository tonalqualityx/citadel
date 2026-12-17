'use client';

import { use } from 'react';
import { HubContainerView } from '@/components/domain/hub/HubContainerView';

export default function HubOpenPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params);
  return <HubContainerView containerKey={decodeURIComponent(key)} />;
}
