'use client';

import * as React from 'react';
import { Spinner } from '@/components/ui/spinner';
import { ContentPipelineScreen } from '@/components/domain/content-pipeline/ContentPipelineScreen';

/** /content: the content pipeline screen (task 9e87ba96; spec implementation/plans/content-pipeline-screen.md, section 10). */
export default function ContentPipelinePage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      }
    >
      <ContentPipelineScreen />
    </React.Suspense>
  );
}
