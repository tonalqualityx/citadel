'use client';

import { use } from 'react';
import { HubContainerView } from '@/components/domain/hub/HubContainerView';

export default function HubProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <HubContainerView containerKey={`c:project:${decodeURIComponent(id)}`} />;
}
